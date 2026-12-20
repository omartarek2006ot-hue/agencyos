import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SessionContext } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiConfig } from "./config";
import { SYSTEM_PROMPT, contextBlock } from "./prompt";
import { AI_TOOLS, apiToolsFor, runTool, type ToolRun } from "./tools";
import { unverifiedFigures } from "./grounding";

type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaMessage = Anthropic.Beta.BetaMessage;

import type { Source, TurnEvent, TurnStatus } from "./types";
export type { Source, TurnEvent, TurnStatus };

export class TurnError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

type StoredMessage = {
  id: number; role: "user" | "assistant"; content: string; api_messages: BetaMessageParam[] | null;
  sources: Source[]; status: TurnStatus;
};

const TITLE_MAX = 80;
const titleFrom = (q: string) => {
  const t = q.replace(/\s+/g, " ").trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
};

/** Questions from this user in the last 24 hours, for the daily limit. */
async function questionsToday(ctx: SessionContext): Promise<number> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await admin.from("ai_messages").select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).eq("role", "user").gte("created_at", since);
  return count ?? 0;
}

/** Plain text of tool results in API messages (for the figure check). */
function toolResultTexts(messages: BetaMessageParam[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    if (m.role !== "user" || typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_result") {
        if (typeof b.content === "string") out.push(b.content);
        else for (const c of b.content ?? []) if (c.type === "text") out.push(c.text);
      }
    }
  }
  return out;
}

function textOf(message: BetaMessage): string {
  return message.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
}

function friendlyApiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "The AI service rejected the server's API key. An administrator needs to check ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.PermissionDeniedError) return "The AI service refused this request for the configured API key.";
  if (e instanceof Anthropic.NotFoundError) return "The configured AI model is not available to this API key.";
  if (e instanceof Anthropic.RateLimitError) return "The AI service is busy (rate limit). Please try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return "The AI service could not process this request.";
  if (e instanceof Anthropic.APIConnectionError) return "Could not reach the AI service. Please try again.";
  if (e instanceof Anthropic.APIError) return `The AI service returned an error (${e.status ?? "unknown"}). Please try again.`;
  return "Something went wrong while answering.";
}

/**
 * Answers one question in a conversation, streaming progress through `emit`.
 * The question and the answer are stored with the service role only after the
 * caller has checked the user's session and the ai.use permission.
 */
export async function runTurn(opts: {
  ctx: SessionContext; conversationId: string | null; question: string;
  emit: (e: TurnEvent) => void; signal: AbortSignal;
}): Promise<void> {
  const { ctx, question, emit, signal } = opts;
  const cfg = aiConfig();
  const admin = createAdminClient();

  if ((await questionsToday(ctx)) >= cfg.dailyLimit) {
    throw new TurnError(`You have reached the limit of ${cfg.dailyLimit} questions in 24 hours. Please try again later.`, 429);
  }

  // Conversation: load (own only) or create.
  let conversationId = opts.conversationId;
  let history: StoredMessage[] = [];
  if (conversationId) {
    const { data: conv } = await admin.from("ai_conversations").select("id, title, user_id, organization_id")
      .eq("id", conversationId).maybeSingle();
    if (!conv || conv.user_id !== ctx.user.id || conv.organization_id !== ctx.organization.id) throw new TurnError("Conversation not found.", 404);
    const { data, error } = await admin.from("ai_messages").select("id, role, content, api_messages, sources, status")
      .eq("conversation_id", conversationId).order("id");
    if (error) throw new TurnError("Could not load the conversation.", 500);
    history = (data ?? []) as StoredMessage[];
    // Earlier answers may contain data from tools this user can no longer use.
    const allowed = new Set(AI_TOOLS.filter((t) => t.permissions.some((p) => ctx.permissions.has(p))).map((t) => t.name));
    if (history.some((m) => m.sources.some((s) => !allowed.has(s.tool as never)))) {
      throw new TurnError("Your access has changed since this conversation started. Please start a new conversation.", 409);
    }
    emit({ type: "conversation", id: conv.id, title: conv.title });
  } else {
    const { data, error } = await admin.from("ai_conversations")
      .insert({ organization_id: ctx.organization.id, user_id: ctx.user.id, title: titleFrom(question) })
      .select("id, title").single();
    if (error || !data) throw new TurnError("Could not start a conversation.", 500);
    conversationId = data.id as string;
    emit({ type: "conversation", id: data.id, title: data.title });
  }

  const { error: qErr } = await admin.from("ai_messages").insert({
    conversation_id: conversationId, organization_id: ctx.organization.id, user_id: ctx.user.id, role: "user", content: question,
  });
  if (qErr) throw new TurnError("Could not save your question.", 500);

  // Rebuild the API conversation exactly as it was sent before (append-only).
  const messages: BetaMessageParam[] = [];
  for (const m of history) {
    if (m.role === "user") messages.push({ role: "user", content: m.content });
    else if (m.api_messages) messages.push(...m.api_messages);
  }
  messages.push({ role: "user", content: question });
  const turnStart = messages.length;

  const client = new Anthropic({ maxRetries: 2, timeout: 5 * 60 * 1000 });
  const tools = apiToolsFor(ctx);
  const sources: Source[] = [];
  let status: TurnStatus = "complete";
  let errorText: string | undefined;
  let finalText = "";
  let usage = { input: 0, output: 0, cacheRead: 0 };
  let model = cfg.model;
  let jsonRetries = 0;

  try {
    for (let round = 0; ; round++) {
      if (signal.aborted) { status = "error"; errorText = "Stopped."; break; }
      const lastRound = round >= cfg.maxRounds;
      const stream = client.beta.messages.stream({
        model: cfg.model,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: cfg.effort },
        cache_control: { type: "ephemeral" },
        system: [
          { type: "text", text: SYSTEM_PROMPT },
          { type: "text", text: contextBlock(ctx) },
        ],
        tools,
        // After the last allowed round, tools are withdrawn so the model must answer.
        tool_choice: lastRound ? { type: "none" } : { type: "auto" },
        messages,
      }, { signal });
      stream.on("text", (delta) => emit({ type: "text", delta }));

      let message: BetaMessage;
      try {
        message = await stream.finalMessage();
        jsonRetries = 0;
      } catch (e) {
        // A tool input that could not be parsed at all: re-issue the round (twice at most).
        if (e instanceof Anthropic.APIError || signal.aborted || jsonRetries++ >= 2) throw e;
        continue;
      }

      model = message.model;
      usage = {
        input: usage.input + message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0),
        output: usage.output + message.usage.output_tokens,
        cacheRead: usage.cacheRead + (message.usage.cache_read_input_tokens ?? 0),
      };

      if (message.stop_reason === "refusal") {
        status = "refused";
        finalText += textOf(message);
        break;
      }
      messages.push({ role: "assistant", content: message.content } as BetaMessageParam);
      finalText += textOf(message);

      const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (message.stop_reason === "max_tokens") { status = "truncated"; break; }
      if (message.stop_reason === "pause_turn") continue;
      if (calls.length === 0) break;

      for (const c of calls) emit({ type: "tool", id: c.id, tool: c.name, state: "running" });
      const runs: ToolRun[] = await Promise.all(calls.map((c) => runTool(ctx, c.name, c.input)));
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map((c, i) => {
        const r = runs[i];
        sources.push({ tool: r.tool, summary: r.summary, href: r.href, ok: r.ok });
        emit({ type: "tool", id: c.id, tool: c.name, state: r.ok ? "done" : "error", summary: r.summary, href: r.href });
        return { type: "tool_result", tool_use_id: c.id, content: r.result, ...(r.ok ? {} : { is_error: true }) };
      });
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (signal.aborted) { status = "error"; errorText = "Stopped."; }
    else {
      console.error("[ai] turn failed", e);
      status = "error";
      errorText = friendlyApiError(e);
    }
  }

  // The figure check covers every tool result in the conversation and the user's own words.
  const knownSources = [...toolResultTexts(messages), ...history.filter((m) => m.role === "user").map((m) => m.content), question];
  const unverified = status === "complete" || status === "truncated" ? unverifiedFigures(finalText, knownSources) : [];
  if (status === "refused" && !finalText) finalText = "I can't help with that request.";

  // Only a finished turn is replayed later; a failed or refused one is kept for the record only.
  const turnMessages = messages.slice(turnStart);
  // A truncated answer may end in an unanswered tool call, which cannot be replayed.
  const replayable = status === "complete";
  const { data: saved, error: aErr } = await admin.from("ai_messages").insert({
    conversation_id: conversationId, organization_id: ctx.organization.id, user_id: ctx.user.id, role: "assistant",
    content: finalText.slice(0, 100000), api_messages: replayable && turnMessages.length ? turnMessages : null,
    sources, unverified, status, error: errorText ?? null, model,
    input_tokens: usage.input, output_tokens: usage.output, cache_read_tokens: usage.cacheRead,
  }).select("id").single();
  if (aErr || !saved) {
    console.error("[ai] could not save the answer", aErr);
    emit({ type: "error", message: "The answer could not be saved." });
    return;
  }
  emit({ type: "done", messageId: saved.id as number, status, sources, unverified, error: errorText });
}
