/**
 * A local stand-in for the Anthropic Messages API, for tests only. It speaks the
 * streaming protocol (server-sent events), asks for AgencyOS tools based on
 * keywords in the question, and writes answers from the tool results it is sent,
 * so the app's tool loop, permission filtering, storage and figure check can be
 * tested end to end without a real API key.
 *
 *   node tests/e2e/fake-anthropic.mjs        (port 4020; ANTHROPIC_BASE_URL=http://127.0.0.1:4020)
 *   POST /__control {"mode":"ok"|"slow"|"overloaded"|"auth"|"refusal"|"invent"}
 *   POST /__control {"reset":true}
 *   GET  /__state   requests received (headers that matter, tools offered, message roles)
 *
 * It is not a model and proves nothing about answer quality.
 */
import http from "node:http";

// The SDK may send the key as x-api-key or as "Authorization: Bearer <key>".
function keyOf(req) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
  return req.headers["x-api-key"] || (bearer ? bearer[1] : "");
}

const PORT = Number(process.env.FAKE_ANTHROPIC_PORT ?? 4020);
const state = { mode: "ok", requests: [] };

const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    const t = m.content.find((b) => b.type === "text");
    if (t) return t.text;
  }
  return "";
}

/** Tools to call for a question, as [name, input]. */
function plan(q, offered) {
  const s = q.toLowerCase();
  const want = [];
  if (/profit|campaign|budget|roas/.test(s)) want.push(["campaign_performance", { period: "12m", client_id: null, campaign_id: null }]);
  if (/connect|integration|meta|tiktok|google/.test(s)) want.push(["ad_integration_status", {}]);
  if (/workload|team|busy/.test(s)) want.push(["team_workload", {}]);
  if (/overdue|tasks/.test(s)) want.push(["list_tasks", { state: "overdue", project_id: null, client_id: null, assignee_id: null }]);
  if (/brief/.test(s)) want.push(["list_projects", { status: "all", client_id: null, search: "Summer Glow" }]);
  if (/invoice|owe/.test(s)) want.push(["invoices_summary", { client_id: null }]);
  if (want.length === 0) want.push(["agency_overview", { period: "30d" }]);
  return { allowed: want.filter(([n]) => offered.includes(n)), denied: want.filter(([n]) => !offered.includes(n)) };
}

function answerFrom(results, denied) {
  const parts = [];
  for (const { name, data } of results) {
    if (data?.error) { parts.push(`I could not read ${name}: ${data.error}`); continue; }
    if (name === "campaign_performance") {
      const t = data.totals; const worst = data.campaigns[0];
      parts.push(`Across ${data.period.label.toLowerCase()}, net revenue was ${data.currency} ${t.net_revenue} and profit was ${data.currency} ${t.profit} (ROI ${t.roi_pct}%, ROAS ${t.roas}).`);
      if (worst) parts.push(`The weakest campaign is **${worst.campaign}** for ${worst.client}: profit ${data.currency} ${worst.profit}, status ${worst.performance}.`);
    } else if (name === "ad_integration_status") {
      parts.push(data.map((p) => `- ${p.platform}: ${p.connection}${p.server_configured ? "" : " (server not configured)"}`).join("\n"));
    } else if (name === "team_workload") {
      const top = data.members[0];
      parts.push(top ? `The busiest person is ${top.name} with ${top.open_tasks} open tasks (load ${top.load_pct}%).` : "No team members found.");
    } else if (name === "list_tasks") {
      parts.push(`There are ${data.tasks.length} overdue tasks.`);
    } else if (name === "list_projects") {
      const p = data[0];
      parts.push(p ? `## Campaign brief: ${p.name}\n\nClient: ${p.client}. Status: ${p.status}.\n\n### Objectives\nTo be completed.` : "No matching project.");
    } else if (name === "invoices_summary") {
      parts.push(`Outstanding: ${data.base_currency} ${data.outstanding_base} across ${data.outstanding_count} invoices.`);
    } else if (name === "agency_overview") {
      parts.push(`You have ${data.clients.active} active clients and ${data.tasks.overdue} overdue tasks.`);
    }
  }
  if (denied.length) parts.push("Some of that is outside your access, so I can't report it.");
  return parts.join("\n\n") || "I found nothing to report.";
}

async function sse(res, events) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  for (const e of events) {
    if (res.destroyed) return;
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    // "slow" mode: stream over several seconds so a client can stop mid-answer.
    if (state.mode === "slow") await new Promise((r) => setTimeout(r, 300));
  }
  res.end();
}

let seq = 0;
function streamMessage(res, model, blocks, stopReason) {
  const id = `msg_fake_${++seq}`;
  const events = [{ type: "message_start", message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 } } }];
  blocks.forEach((b, index) => {
    if (b.type === "thinking") {
      events.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      events.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: `sig-${id}` } });
    } else if (b.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      for (const chunk of b.text.match(/[\s\S]{1,40}/g) ?? []) events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: chunk } });
    } else {
      events.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      const s = JSON.stringify(b.input);
      for (const chunk of s.match(/[\s\S]{1,12}/g) ?? []) events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: chunk } });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 150 } });
  events.push({ type: "message_stop" });
  sse(res, events);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/__state") return json(res, 200, state);
  if (url.pathname === "/__control" && req.method === "POST") {
    const b = JSON.parse((await readBody(req)) || "{}");
    if (b.reset) { state.mode = "ok"; state.requests = []; }
    if (b.mode) state.mode = b.mode;
    return json(res, 200, { ok: true, mode: state.mode });
  }
  if (url.pathname !== "/v1/messages" || req.method !== "POST") return json(res, 404, { type: "error", error: { type: "not_found_error", message: "Not found" } });

  const body = JSON.parse(await readBody(req));
  const offered = (body.tools ?? []).map((t) => t.name);
  state.requests.push({
    apiKey: keyOf(req) ? "present" : "missing",
    beta: req.headers["anthropic-beta"] ?? null,
    model: body.model, stream: body.stream, fallbacks: body.fallbacks ?? null, effort: body.output_config?.effort ?? null,
    thinking: body.thinking ?? null, toolChoice: body.tool_choice ?? null,
    system: (body.system ?? []).map((s) => s.text.slice(0, 80)),
    tools: offered, eager: (body.tools ?? []).every((t) => t.eager_input_streaming === true),
    roles: body.messages.map((m) => m.role),
    replayedSignatures: body.messages.flatMap((m) => (m.role === "assistant" && Array.isArray(m.content) ? m.content.filter((c) => c.type === "thinking").map((c) => c.signature) : [])),
  });

  if (!keyOf(req)) return json(res, 401, { type: "error", error: { type: "authentication_error", message: "missing key" } });
  if (state.mode === "auth") return json(res, 401, { type: "error", error: { type: "authentication_error", message: "invalid API key" } });
  if (state.mode === "overloaded") return json(res, 529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } });

  const model = body.model;
  if (state.mode === "refusal") return streamMessage(res, model, [], "refusal");

  const last = body.messages[body.messages.length - 1];
  const toolResults = Array.isArray(last.content) ? last.content.filter((b) => b.type === "tool_result") : [];
  if (toolResults.length === 0) {
    if (state.mode === "invent") {
      return streamMessage(res, model, [{ type: "thinking" }, { type: "text", text: "Revenue last quarter was EGP 987,654.32, up 41.7%." }], "end_turn");
    }
    const { allowed, denied } = plan(lastUserText(body.messages), offered);
    if (allowed.length === 0) return streamMessage(res, model, [{ type: "thinking" }, { type: "text", text: answerFrom([], denied) }], "end_turn");
    return streamMessage(res, model, [
      { type: "thinking" },
      ...allowed.map(([name, input], i) => ({ type: "tool_use", id: `toolu_fake_${seq}_${i}`, name, input })),
    ], "tool_use");
  }

  // Map tool_use ids back to names from the previous assistant message.
  const prev = body.messages[body.messages.length - 2];
  const names = Object.fromEntries((prev.content ?? []).filter((b) => b.type === "tool_use").map((b) => [b.id, b.name]));
  const results = toolResults.map((r) => {
    const text = typeof r.content === "string" ? r.content : (r.content ?? []).map((c) => c.text).join("");
    let data; try { data = JSON.parse(text); } catch { data = { error: text }; }
    return { name: names[r.tool_use_id], data };
  });
  const { denied } = plan(lastUserText(body.messages), offered);
  return streamMessage(res, model, [{ type: "thinking" }, { type: "text", text: answerFrom(results, denied) }], "end_turn");
});

server.listen(PORT, "127.0.0.1", () => console.log(`Fake Anthropic API on http://127.0.0.1:${PORT}`));
