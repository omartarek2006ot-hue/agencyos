import "server-only";
import type { SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import type { Source, TurnStatus } from "@/lib/ai/types";

export type ConversationSummary = { id: string; title: string; updated_at: string };
export type ChatMessage = {
  id: number; role: "user" | "assistant"; content: string; sources: Source[]; unverified: string[];
  status: TurnStatus; error: string | null; created_at: string;
};

/** The signed-in person's own conversations (RLS returns no one else's). */
export async function listConversations(ctx: SessionContext): Promise<ConversationSummary[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("ai_conversations").select("id, title, updated_at")
    .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id)
    .order("updated_at", { ascending: false }).limit(100);
  if (error) throw new Error(`Could not load conversations: ${error.message}`);
  return (data ?? []) as ConversationSummary[];
}

export async function getConversation(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data: conv } = await supabase.from("ai_conversations").select("id, title, updated_at")
    .eq("id", id).eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).maybeSingle();
  if (!conv) return null;
  const { data, error } = await supabase.from("ai_messages")
    .select("id, role, content, sources, unverified, status, error, created_at").eq("conversation_id", id).order("id");
  if (error) throw new Error(`Could not load the conversation: ${error.message}`);
  return { conversation: conv as ConversationSummary, messages: (data ?? []) as ChatMessage[] };
}

export type UsageRow = {
  user_id: string; name: string; conversations: number; questions: number; answers: number; failed: number;
  input_tokens: number; output_tokens: number; cache_read_tokens: number; last_used: string | null;
};

/** Per-member usage for a period, without any content. Owners only (users.manage). */
export async function getAiUsage(ctx: SessionContext, from: string, to: string): Promise<UsageRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ai_usage_summary", { p_org: ctx.organization.id, p_from: from, p_to: to });
  if (error) throw new Error(`Could not load AI usage: ${error.message}`);
  return (data ?? []) as UsageRow[];
}
