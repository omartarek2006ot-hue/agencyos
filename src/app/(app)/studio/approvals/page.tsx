import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { formatDate, formatInTz, isoDateInTz } from "@/lib/tz";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/empty-state";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { one, uuidParam, type SearchParams } from "@/lib/list-params";
import {
  APPROVAL_PAGE, approvalCounts, contentForApproval, getStudioOptions, listApprovals, parseApprovalParams,
} from "@/features/studio/queries";
import { ApprovalStatusBadge, AudienceBadge } from "@/features/studio/badges";
import { NewApprovalButton } from "@/features/studio/approval-forms";

export const metadata: Metadata = { title: "Approvals" };

const TABS = [
  { key: "open", label: "Open" },
  { key: "pending", label: "Awaiting review" },
  { key: "changes_requested", label: "Changes requested" },
  { key: "approved", label: "Approved" },
  { key: "all", label: "All" },
] as const;

function hrefWith(raw: SearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v && k !== "new" && k !== "content") next.set(k, v);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  next.delete("page");
  const qs = next.toString();
  return qs ? `/studio/approvals?${qs}` : "/studio/approvals";
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("creative.read");
  const raw = await searchParams;
  const p = parseApprovalParams(raw);
  const canWrite = ctx.permissions.has("creative.write");
  const tz = ctx.organization.timezone;
  const [options, { rows, total }, counts, contentOptions] = await Promise.all([
    getStudioOptions(ctx),
    listApprovals(ctx, p),
    approvalCounts(ctx),
    canWrite ? contentForApproval(ctx) : Promise.resolve([]),
  ]);
  const today = isoDateInTz(new Date(), tz);
  const filterKeys = ["q", "audience", "client"];
  const filtered = filterKeys.some((k) => (p as Record<string, unknown>)[k]);

  // ?new=1&content=<id> (from the content planner) opens the form prefilled.
  const contentId = uuidParam(raw, "content");
  const linked = contentId ? contentOptions.find((c) => c.id === contentId) : undefined;
  const autoOpen = canWrite && one(raw, "new") === "1";
  const newButton = canWrite ? (
    <NewApprovalButton options={options} contentOptions={contentOptions} autoOpen={autoOpen}
      defaults={linked ? { contentItemId: linked.id, title: linked.title } : undefined} />
  ) : null;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Creative Studio"
        title="Approvals"
        description={`Work sent to clients and approvers. ${counts.pending} awaiting review, ${counts.changes} with changes requested.`}
        actions={newButton}
      />
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <nav aria-label="Approval status" className="inline-flex w-fit flex-wrap rounded-md border border-border bg-surface p-0.5">
          {TABS.map((t) => (
            <Link key={t.key} href={hrefWith(raw, { status: t.key === "open" ? null : t.key })} aria-current={p.status === t.key ? "page" : undefined}
              className={cn("rounded px-3 py-1.5 text-[13px] font-medium", p.status === t.key ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}>
              {t.label}
            </Link>
          ))}
        </nav>
        <FilterBar>
          <SearchBox placeholder="Search requests" className="sm:w-52" />
          <FilterSelect label="Reviewer" param="audience" allLabel="Client and internal" className="sm:w-44"
            options={[{ value: "client", label: "Client reviews" }, { value: "internal", label: "Internal reviews" }]} />
          <FilterSelect label="Client" param="client" allLabel="All clients" className="sm:w-40" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
          <ClearFilters params={filterKeys} />
        </FilterBar>
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={BadgeCheck}
            title={filtered ? "No requests match these filters" : p.status === "open" ? "Nothing waiting for approval" : "No requests here"}
            description={filtered ? "Try a different search or clear the filters." : "Send files or planned content to a client or an approver from here or from the Media Library."}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH>Request</TH>
                  <TH>Reviewer</TH>
                  <TH>Round</TH>
                  <TH>Review by</TH>
                  <TH>Status</TH>
                  <TH>Updated</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const late = r.due_date && r.due_date < today && r.status === "pending";
                  return (
                    <TR key={r.id}>
                      <TD className="min-w-60">
                        <Link href={`/studio/approvals/${r.id}`} className="font-medium hover:text-gold">{r.title}</Link>
                        <p className="text-xs text-muted">{r.client?.name} · {r.project?.name}{r.content ? ` · ${r.content.title}` : ""}</p>
                      </TD>
                      <TD><AudienceBadge audience={r.audience} /></TD>
                      <TD className="tabular">{r.current_round}</TD>
                      <TD className={cn("tabular whitespace-nowrap", late && "text-danger")}>{r.due_date ? `${formatDate(r.due_date)}${late ? " · late" : ""}` : <span className="text-subtle">—</span>}</TD>
                      <TD><ApprovalStatusBadge status={r.status} /></TD>
                      <TD className="tabular text-xs whitespace-nowrap text-muted">{formatInTz(r.updated_at, tz, "date")}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={p.page} pageSize={APPROVAL_PAGE} total={total} />
          </>
        )}
      </Card>
    </div>
  );
}
