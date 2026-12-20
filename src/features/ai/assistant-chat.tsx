"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowUp, Check, Copy, Database, Download, FileText, Loader2, Square, Sparkles, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label, NativeSelect, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { TOOL_LABEL, type Source, type TurnEvent, type TurnStatus } from "@/lib/ai/types";
import type { ChatMessage } from "./queries";
import { Markdown } from "./markdown";

type ToolChip = { id: string; tool: string; state: "running" | "done" | "error"; summary?: string; href?: string };
type Pending = { question: string; text: string; tools: ToolChip[]; error?: string };
export type Starter = { label: string; prompt: string };
type Option = { id: string; name: string };

const PERIODS = [
  { key: "last_month", label: "last month" }, { key: "mtd", label: "this month so far" },
  { key: "qtd", label: "this quarter so far" }, { key: "90d", label: "the last 90 days" }, { key: "ytd", label: "this year so far" },
];

export function AssistantChat({
  conversationId: initialId, initialMessages, starters, projects, clients, initialPrompt,
}: {
  conversationId: string | null;
  initialMessages: ChatMessage[];
  starters: Starter[];
  projects: Option[] | null;
  clients: Option[] | null;
  initialPrompt?: string;
}) {
  const router = useRouter();
  const [conversationId, setConversationId] = React.useState(initialId);
  const [messages, setMessages] = React.useState<ChatMessage[]>(initialMessages);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [input, setInput] = React.useState(initialPrompt ?? "");
  const [requestError, setRequestError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  const busy = pending !== null;

  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, pending?.text, pending?.tools.length]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    if (question.length > 4000) { setRequestError("Keep questions under 4,000 characters."); return; }
    setRequestError(null);
    setInput("");
    const p: Pending = { question, text: "", tools: [] };
    setPending(p);
    const ac = new AbortController();
    abortRef.current = ac;
    let convId = conversationId;
    const isNew = !conversationId;
    let finished = false;
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, message: question }), signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error ?? `The assistant could not answer (${res.status}).`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as TurnEvent;
          if (e.type === "conversation") { convId = e.id; setConversationId(e.id); }
          else if (e.type === "text") { p.text += e.delta; setPending({ ...p }); }
          else if (e.type === "tool") {
            const i = p.tools.findIndex((t) => t.id === e.id);
            const chip: ToolChip = { id: e.id, tool: e.tool, state: e.state, summary: e.summary, href: e.href };
            p.tools = i >= 0 ? p.tools.map((t, j) => (j === i ? chip : t)) : [...p.tools, chip];
            setPending({ ...p });
          } else if (e.type === "done") {
            finished = true;
            const now = new Date().toISOString();
            setMessages((m) => [
              ...m,
              { id: e.messageId - 0.5, role: "user", content: question, sources: [], unverified: [], status: "complete", error: null, created_at: now },
              { id: e.messageId, role: "assistant", content: p.text, sources: e.sources, unverified: e.unverified, status: e.status, error: e.error ?? null, created_at: now },
            ]);
            setPending(null);
          } else if (e.type === "error") {
            p.error = e.message; setPending({ ...p });
          }
        }
      }
      if (!finished) {
        // The question was not answered (limit reached, access changed, saving failed).
        setPending(null);
        setInput(question);
        setRequestError(p.error ?? "The assistant stopped before answering. Please try again.");
      }
    } catch (err) {
      setPending(null);
      if ((err as Error).name === "AbortError") {
        toast.message("Stopped. The partial answer was not kept.");
      } else {
        setInput(question);
        setRequestError((err as Error).message || "The assistant could not answer.");
      }
    } finally {
      abortRef.current = null;
      if (convId && isNew) router.replace(`/ai?c=${convId}`, { scroll: false });
      router.refresh();
    }
  }

  const empty = messages.length === 0 && !pending;

  return (
    <div className="flex min-h-[calc(100dvh-14rem)] flex-col">
      <div className="flex-1 space-y-5 pb-4" aria-live="polite">
        {empty && <EmptyChat starters={starters} projects={projects} clients={clients} onPick={(t) => send(t)} />}
        {messages.map((m) => (m.role === "user" ? <UserBubble key={m.id} text={m.content} /> : <AssistantMessage key={m.id} m={m} />))}
        {pending && (
          <>
            <UserBubble text={pending.question} />
            <div className="flex gap-3">
              <Avatar />
              <div className="min-w-0 flex-1 space-y-2">
                <ToolChips tools={pending.tools} />
                {pending.text ? <Markdown text={pending.text} /> : (
                  <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 className="size-3.5 animate-spin" aria-hidden /> {pending.tools.length ? "Writing the answer…" : "Thinking…"}</p>
                )}
                {pending.error && <Notice tone="danger" icon={XCircle}>{pending.error}</Notice>}
              </div>
            </div>
          </>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="sticky bottom-0 border-t border-border bg-background/95 pt-3 pb-1 backdrop-blur"
        onSubmit={(e) => { e.preventDefault(); void send(input); }}
      >
        {requestError && <p role="alert" className="mb-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">{requestError}</p>}
        <div className="flex items-end gap-2 rounded-lg border border-border-strong bg-surface-2 p-2 focus-within:border-gold/60">
          <Textarea
            aria-label="Ask the assistant"
            id="ai-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(input); } }}
            placeholder="Ask about clients, campaigns, budgets, invoices, the team or content…"
            rows={2}
            maxLength={4000}
            className="max-h-48 min-h-[44px] flex-1 resize-y border-0 bg-transparent px-2 py-1.5 shadow-none focus-visible:ring-0"
          />
          {busy ? (
            <Button type="button" variant="secondary" size="icon" aria-label="Stop" onClick={() => abortRef.current?.abort()}><Square className="size-3.5" /></Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim()}><ArrowUp /></Button>
          )}
        </div>
        <p className="mt-1.5 px-1 text-[11px] text-subtle">
          Answers use only AgencyOS data you can access. Figures that don&apos;t match that data are flagged. AI can still be wrong; check important numbers.
        </p>
      </form>
    </div>
  );
}

function Avatar() {
  return (
    <div className="flex size-7 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-gold-soft">
      <Sparkles className="size-3.5 text-gold" aria-hidden />
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-lg rounded-br-sm bg-surface-3 px-3.5 py-2.5 text-[14px] whitespace-pre-wrap text-foreground">{text}</div>
    </div>
  );
}

function ToolChips({ tools }: { tools: ToolChip[] }) {
  if (!tools.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Data read">
      {tools.map((t) => (
        <li key={t.id} className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]",
          t.state === "error" ? "border-danger/40 text-danger" : "border-border text-muted",
        )}>
          {t.state === "running" ? <Loader2 className="size-3 animate-spin" aria-hidden /> : t.state === "done" ? <Check className="size-3 text-success" aria-hidden /> : <XCircle className="size-3" aria-hidden />}
          {t.state === "running" ? `Reading ${TOOL_LABEL[t.tool] ?? t.tool}…` : t.summary ?? TOOL_LABEL[t.tool] ?? t.tool}
        </li>
      ))}
    </ul>
  );
}

function Notice({ tone, icon: Icon, children }: { tone: "warning" | "danger" | "neutral"; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <div className={cn(
      "flex gap-2 rounded-md border px-3 py-2 text-[13px]",
      tone === "warning" && "border-warning/40 bg-warning-soft text-warning",
      tone === "danger" && "border-danger/30 bg-danger-soft text-danger",
      tone === "neutral" && "border-border bg-surface-2 text-muted",
    )}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

const STATUS_NOTE: Partial<Record<TurnStatus, string>> = {
  refused: "The assistant declined to answer this request.",
  truncated: "The answer was cut off because it reached the length limit. Ask for a shorter or more specific answer.",
};

function AssistantMessage({ m }: { m: ChatMessage }) {
  const [copied, setCopied] = React.useState(false);
  const sources = dedupe(m.sources);
  async function copy() {
    try { await navigator.clipboard.writeText(m.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { toast.error("Could not copy. Select the text and copy it instead."); }
  }
  function download() {
    const header = `<!-- Drafted by the AgencyOS assistant on ${new Date(m.created_at).toLocaleString()} from AgencyOS data. Review before sharing. -->\n\n`;
    const url = URL.createObjectURL(new Blob([header + m.content], { type: "text/markdown;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `agencyos-assistant-${m.id}.md` });
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="flex gap-3">
      <Avatar />
      <div className="min-w-0 flex-1 space-y-2.5">
        {m.content ? <Markdown text={m.content} /> : null}
        {m.status === "error" && <Notice tone="danger" icon={XCircle}>{m.error ?? "The assistant could not answer."} Your question was kept; ask again to retry.</Notice>}
        {STATUS_NOTE[m.status] && <Notice tone="neutral" icon={AlertTriangle}>{STATUS_NOTE[m.status]}</Notice>}
        {m.unverified.length > 0 && (
          <Notice tone="warning" icon={AlertTriangle}>
            <span className="font-medium">Not found in AgencyOS data:</span> {m.unverified.join(", ")}. These figures don&apos;t match anything the assistant read, so they may be calculated or wrong. Check them before using them.
          </Notice>
        )}
        {(sources.length > 0 || m.content) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-subtle">
            {sources.length > 0 ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <Database className="size-3" aria-hidden /> Based on:
                {sources.map((s, i) => (
                  <React.Fragment key={`${s.tool}-${i}`}>
                    {s.href ? <Link href={s.href} className="text-muted underline-offset-4 hover:text-foreground hover:underline">{s.summary}</Link>
                      : <span className={s.ok ? "text-muted" : "text-danger"}>{s.summary}</span>}
                    {i < sources.length - 1 && <span aria-hidden>·</span>}
                  </React.Fragment>
                ))}
              </span>
            ) : m.status === "complete" ? <span>No AgencyOS data was read for this answer.</span> : null}
            {m.content && (
              <span className="ml-auto flex gap-1">
                <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}</Button>
                <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={download}><Download /> Download</Button>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function dedupe(sources: Source[]) {
  const seen = new Set<string>();
  return sources.filter((s) => (seen.has(s.summary) ? false : (seen.add(s.summary), true)));
}

function EmptyChat({ starters, projects, clients, onPick }: { starters: Starter[]; projects: Option[] | null; clients: Option[] | null; onPick: (t: string) => void }) {
  const [project, setProject] = React.useState("");
  const [client, setClient] = React.useState("");
  const [period, setPeriod] = React.useState("last_month");
  const p = projects?.find((x) => x.id === project);
  const c = clients?.find((x) => x.id === client);
  return (
    <div className="space-y-5 py-4">
      <div className="flex items-start gap-3">
        <Avatar />
        <div className="text-[14px] text-foreground/90">
          <p>Ask about your clients, campaigns, budgets, invoices, team workload or content pipeline. I read live AgencyOS data with your access, and I can draft reports and campaign briefs from it.</p>
          <p className="mt-1 text-[13px] text-muted">I can only read. Creating or changing anything stays in the app.</p>
        </div>
      </div>
      {starters.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {starters.map((s) => (
            <button key={s.label} type="button" onClick={() => onPick(s.prompt)}
              className="rounded-lg border border-border bg-surface-1 px-3.5 py-3 text-left text-[13px] text-foreground/90 transition-colors hover:border-gold/50 hover:bg-surface-2">
              {s.label}
            </button>
          ))}
        </div>
      )}
      {(projects || clients) && (
        <div className="grid gap-3 lg:grid-cols-2">
          {projects && (
            <Card className="space-y-2.5 p-4">
              <p className="flex items-center gap-2 text-sm font-medium"><FileText className="size-4 text-gold" aria-hidden /> Campaign brief</p>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="brief-project">Project or campaign</Label>
                <NativeSelect id="brief-project" value={project} onChange={(e) => setProject(e.target.value)}>
                  <option value="">Choose…</option>
                  {projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </NativeSelect>
              </div>
              <Button type="button" size="sm" variant="secondary" disabled={!p}
                onClick={() => p && onPick(`Draft a campaign brief for "${p.name}" (project ID ${p.id}). Use its details, team, deliverables, budget and any results so far. Mark sections with no data as "To be completed".`)}>
                Draft brief
              </Button>
            </Card>
          )}
          {clients && (
            <Card className="space-y-2.5 p-4">
              <p className="flex items-center gap-2 text-sm font-medium"><FileText className="size-4 text-gold" aria-hidden /> Client report</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="report-client">Client</Label>
                  <NativeSelect id="report-client" value={client} onChange={(e) => setClient(e.target.value)}>
                    <option value="">Choose…</option>
                    {clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="report-period">Period</Label>
                  <NativeSelect id="report-period" value={period} onChange={(e) => setPeriod(e.target.value)}>
                    {PERIODS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </NativeSelect>
                </div>
              </div>
              <Button type="button" size="sm" variant="secondary" disabled={!c}
                onClick={() => c && onPick(`Write a performance report for ${c.name} (client ID ${c.id}) covering ${PERIODS.find((x) => x.key === period)!.label} (period "${period}"): results by campaign, spend against budget, MUSE invoices and payments, open issues, and recommendations.`)}>
                Draft report
              </Button>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
