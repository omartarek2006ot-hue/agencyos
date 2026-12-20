import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleAlert, MessageSquareOff } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { aiConfig, aiSetup } from "@/lib/ai/config";
import { AssistantChat, type Starter } from "@/features/ai/assistant-chat";
import { ConversationList } from "@/features/ai/conversation-list";
import { getConversation, listConversations } from "@/features/ai/queries";

export const metadata: Metadata = { title: "AI Assistant" };

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AiPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireContext("ai.use");
  const sp = await searchParams;
  const setup = aiSetup();
  const cfg = aiConfig();
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);

  const header = (
    <PageHeader
      eyebrow="Intelligence"
      title="AI Assistant"
      description="Answers and drafts built only from AgencyOS data you're allowed to see."
      actions={<>
        {setup.ready ? (
          <>
            <Badge tone="neutral">Model: {cfg.model}</Badge>
            {cfg.customEndpoint && <Badge tone="warning" title="ANTHROPIC_BASE_URL is set: requests go to a custom endpoint, not directly to Anthropic.">Custom API endpoint</Badge>}
          </>
        ) : <Badge tone="warning">Not configured</Badge>}
        {can("users.manage") && (
          <Link href="/ai/usage" className="text-[13px] text-muted underline-offset-4 hover:text-foreground hover:underline">Usage</Link>
        )}
      </>}
    />
  );

  if (!setup.ready) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card>
          <CardHeader className="flex-col gap-1">
            <CardTitle>The assistant isn&apos;t set up on this server yet</CardTitle>
            <p className="text-[13px] text-muted">An administrator needs to add these server-only environment variables and restart the app. Nothing is sent to an AI service until then.</p>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-[13px]">
              <SetupItem ok={setup.apiKey} name="ANTHROPIC_API_KEY" text="An Anthropic API key (Claude Console). Kept on the server; never sent to browsers." />
              <SetupItem ok={setup.serviceRole} name="SUPABASE_SERVICE_ROLE_KEY" text="Lets the server save conversations so nobody can tamper with stored answers." />
            </ul>
            <p className="mt-4 text-[12px] text-subtle">Optional: AI_MODEL (default {cfg.model}), AI_EFFORT (default medium), AI_DAILY_MESSAGE_LIMIT (default 100 questions per person per 24 hours).</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const requested = one(sp.c);
  const activeId = requested && UUID.test(requested) ? requested : null;
  const prompt = one(sp.q)?.slice(0, 1000);
  const supabase = await createClient();
  const [conversations, active, projects, clients] = await Promise.all([
    listConversations(ctx),
    activeId ? getConversation(ctx, activeId) : Promise.resolve(null),
    can("projects.read")
      ? supabase.from("projects").select("id, name").eq("organization_id", ctx.organization.id).in("status", ["planning", "active", "on_hold"]).order("name").limit(300)
      : Promise.resolve({ data: null }),
    can("finance.read")
      ? supabase.from("clients").select("id, name").eq("organization_id", ctx.organization.id).in("status", ["onboarding", "active", "paused"]).order("name").limit(300)
      : Promise.resolve({ data: null }),
  ]);

  const starters: Starter[] = [
    can("dashboard.view") && { label: "How is the agency doing this month?", prompt: "Give me a summary of how the agency is doing this month: clients, projects, deadlines and anything that needs attention." },
    can("finance.read") && { label: "Which campaigns are losing money or over budget?", prompt: "Which campaigns are losing money, over budget or below plan over the last 90 days? Explain why and suggest what to do." },
    can("finance.read") && { label: "Summarize open financial alerts", prompt: "Summarize the open financial alerts and tell me which to deal with first." },
    can("team.read") && { label: "Who on the team is overloaded?", prompt: "Who on the team is overloaded or under-used right now? Suggest how to rebalance work." },
    can("tasks.read") && { label: "What's overdue?", prompt: "List the overdue tasks, grouped by project, with who owns each." },
    can("invoices.read") && { label: "Which invoices are overdue?", prompt: "Which client invoices are unpaid or overdue, and how much do we have outstanding?" },
    (can("finance.read") || can("integrations.manage")) && { label: "Which ad platforms are connected?", prompt: "Which advertising platforms are connected, and when did each last sync?" },
    can("creative.read") && { label: "What's in the content pipeline?", prompt: "What content is scheduled for the next 14 days, and which approvals are still waiting?" },
  ].filter(Boolean).slice(0, 6) as Starter[];

  return (
    <div className="flex flex-col gap-6">
      {header}
      <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-4 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto">
          <ConversationList items={conversations} activeId={active?.conversation.id ?? null} timezone={ctx.organization.timezone} />
        </aside>
        <section className="min-w-0 max-w-3xl">
          {activeId && !active ? (
            <EmptyState icon={MessageSquareOff} title="Conversation not found" description="It may have been deleted, or it belongs to someone else."
              action={<Button asChild variant="secondary" size="sm"><Link href="/ai">Start a new conversation</Link></Button>} />
          ) : (
            <AssistantChat
              key={active?.conversation.id ?? "new"}
              conversationId={active?.conversation.id ?? null}
              initialMessages={active?.messages ?? []}
              starters={starters}
              projects={(projects.data as { id: string; name: string }[] | null) ?? null}
              clients={(clients.data as { id: string; name: string }[] | null) ?? null}
              initialPrompt={active ? undefined : prompt}
            />
          )}
        </section>
      </div>
    </div>
  );
}

function SetupItem({ ok, name, text }: { ok: boolean; name: string; text: string }) {
  return (
    <li className="flex gap-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="Set" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Missing" />}
      <span><code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[12px]">{name}</code> <span className="text-muted">— {text}</span></span>
    </li>
  );
}
