import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, BarChart3 } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { aiConfig, aiSetup } from "@/lib/ai/config";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatInTz } from "@/lib/tz";
import { getAiUsage } from "@/features/ai/queries";

export const metadata: Metadata = { title: "AI Usage" };

const RANGES = { "7": 7, "30": 30, "90": 90 } as const;
const count = (n: number | string) => Number(n).toLocaleString("en-US");

export default async function AiUsagePage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const ctx = await requireContext("users.manage");
  const sp = await searchParams;
  const days = RANGES[(sp.days ?? "30") as keyof typeof RANGES] ?? 30;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const cfg = aiConfig();
  const setup = aiSetup();
  const rows = await getAiUsage(ctx, from.toISOString(), to.toISOString());
  const tz = ctx.organization.timezone;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/ai" className="inline-flex w-fit items-center gap-1 text-xs text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> AI Assistant
      </Link>
      <PageHeader
        eyebrow="Intelligence"
        title="AI Usage"
        description="How much each person used the assistant. Counts and token totals only; conversations stay private to the person who had them."
        actions={
          <nav aria-label="Period" className="flex items-center gap-1">
            {Object.keys(RANGES).map((d) => (
              <Link key={d} href={`/ai/usage?days=${d}`} aria-current={Number(d) === days ? "page" : undefined}
                className={`rounded-md px-2.5 py-1.5 text-[13px] ${Number(d) === days ? "bg-surface-2 text-foreground" : "text-muted hover:text-foreground"}`}>
                Last {d} days
              </Link>
            ))}
          </nav>
        }
      />
      <Card>
        <CardHeader><CardTitle>Configuration</CardTitle></CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-xs text-subtle">Status</p>{setup.ready ? <Badge tone="success">Configured</Badge> : <Badge tone="warning">Not configured</Badge>}</div>
          <div><p className="text-xs text-subtle">Model</p><p>{cfg.model}{cfg.customEndpoint && <Badge tone="warning" className="ml-2">Custom API endpoint</Badge>}</p></div>
          <div><p className="text-xs text-subtle">Effort</p><p>{cfg.effort}</p></div>
          <div><p className="text-xs text-subtle">Daily limit per person</p><p>{cfg.dailyLimit} questions / 24 hours</p></div>
        </CardContent>
      </Card>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={BarChart3} title="No assistant use in this period" description="Questions people ask the assistant will be counted here." />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">Person</TH>
                <TH className="text-right">Conversations</TH>
                <TH className="text-right">Questions</TH>
                <TH className="text-right">Answered</TH>
                <TH className="text-right">Not answered</TH>
                <TH className="hidden text-right md:table-cell">Input tokens</TH>
                <TH className="hidden text-right md:table-cell">Output tokens</TH>
                <TH className="hidden text-right lg:table-cell">Cached input</TH>
                <TH className="pr-5">Last used</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.user_id}>
                  <TD className="pl-5 text-[13px]">{r.name}</TD>
                  <TD className="tabular text-right text-[13px]">{count(r.conversations)}</TD>
                  <TD className="tabular text-right text-[13px]">{count(r.questions)}</TD>
                  <TD className="tabular text-right text-[13px]">{count(r.answers)}</TD>
                  <TD className="tabular text-right text-[13px]">{count(r.failed)}</TD>
                  <TD className="tabular hidden text-right text-[13px] md:table-cell">{count(r.input_tokens)}</TD>
                  <TD className="tabular hidden text-right text-[13px] md:table-cell">{count(r.output_tokens)}</TD>
                  <TD className="tabular hidden text-right text-[13px] lg:table-cell">{count(r.cache_read_tokens)}</TD>
                  <TD className="tabular pr-5 text-[13px] whitespace-nowrap text-muted">{r.last_used ? formatInTz(r.last_used, tz, "datetime") : "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
