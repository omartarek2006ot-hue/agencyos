import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/empty-state";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatInTz } from "@/lib/tz";
import { cn } from "@/lib/utils";
import { pick, type SearchParams } from "@/lib/list-params";
import { portalApprovals, requirePortal } from "@/features/portal/queries";
import { ApprovalStatusBadge } from "@/features/studio/badges";

export const metadata: Metadata = { title: "Approvals" };

const TABS = [
  { key: "open", label: "Open" },
  { key: "done", label: "Decided" },
  { key: "all", label: "All" },
] as const;

export default async function PortalApprovalsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, summary } = await requirePortal();
  const projectName = new Map(summary.projects.map((p) => [p.id, p.name]));
  const show = pick(await searchParams, "show", ["open", "done", "all"] as const) ?? "open";
  const rows = await portalApprovals(ctx, show);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Approvals</h1>
          <p className="mt-1 text-sm text-muted">Review work from {ctx.organization.name}: approve it, or tell the team what to change.</p>
        </div>
        <nav aria-label="Approval status" className="inline-flex w-fit rounded-md border border-border bg-surface p-0.5">
          {TABS.map((t) => (
            <Link key={t.key} href={t.key === "open" ? "/portal/approvals" : `/portal/approvals?show=${t.key}`} aria-current={show === t.key ? "page" : undefined}
              className={cn("rounded px-3 py-1.5 text-[13px] font-medium", show === t.key ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}>
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={BadgeCheck} title={show === "open" ? "Nothing waiting for you" : "No approvals here yet"}
            description={show === "open" ? "When the team sends work for your review, it appears here." : undefined} />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>Request</TH>
                <TH>Round</TH>
                <TH>Review by</TH>
                <TH>Status</TH>
                <TH>Updated</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="min-w-56">
                    <Link href={`/portal/approvals/${r.id}`} className="font-medium hover:text-gold">{r.title}</Link>
                    <p className="text-xs text-muted">{projectName.get(r.project_id) ?? "Project"}</p>
                  </TD>
                  <TD className="tabular">{r.current_round}</TD>
                  <TD className="tabular whitespace-nowrap">{formatDate(r.due_date)}</TD>
                  <TD><ApprovalStatusBadge status={r.status} /></TD>
                  <TD className="tabular text-xs whitespace-nowrap text-muted">{formatInTz(r.updated_at, ctx.organization.timezone, "date")}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
