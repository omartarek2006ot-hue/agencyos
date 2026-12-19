import Link from "next/link";
import { addDays } from "date-fns";
import { ArrowRight, BadgeCheck, CalendarDays, FolderKanban } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ProgressBar } from "@/components/shared/progress-bar";
import { DeliverableStatusBadge, ProjectStatusBadge } from "@/components/shared/status";
import { formatDate, isoDateInTz } from "@/lib/tz";
import { formatMoney, toDecimal } from "@/lib/money";
import { humanize } from "@/lib/utils";
import { portalApprovals, portalContent, portalInvoices, requirePortal } from "@/features/portal/queries";
import { ApprovalStatusBadge, PlatformBadge } from "@/features/studio/badges";

export default async function PortalOverviewPage() {
  const { ctx, summary } = await requirePortal();
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const horizon = addDays(new Date(`${today}T12:00:00Z`), 30).toISOString().slice(0, 10);
  const [approvals, content, invoices] = await Promise.all([
    portalApprovals(ctx, "open"),
    portalContent(ctx, today, horizon),
    portalInvoices(ctx),
  ]);
  const waiting = approvals.filter((a) => a.status === "pending");
  const outstanding = invoices.filter((i) => ["sent", "partially_paid", "overdue"].includes(i.status));
  const byCurrency = new Map<string, ReturnType<typeof toDecimal>>();
  for (const i of outstanding) byCurrency.set(i.currency, (byCurrency.get(i.currency) ?? toDecimal(0)).plus(toDecimal(i.balance_due)));
  const projectName = new Map(summary.projects.map((p) => [p.id, p.name]));
  const upcomingDeliverables = summary.deliverables.filter((d) => !["approved", "delivered"].includes(d.status)).slice(0, 8);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Welcome{ctx.profile.full_name ? `, ${ctx.profile.full_name.split(" ")[0]}` : ""}</h1>
        <p className="mt-1 text-sm text-muted">Your projects, work waiting for your approval and upcoming content from {ctx.organization.name}.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Waiting for your approval" value={String(waiting.length)} href="/portal/approvals" highlight={waiting.length > 0} />
        <Stat label="Content in the next 30 days" value={String(content.length)} href="/portal/content" />
        <Stat label="Balance due" value={byCurrency.size ? [...byCurrency].map(([c, v]) => formatMoney(v.toFixed(2), c)).join(" · ") : "Nothing due"} href="/portal/invoices" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <CardHeader className="items-center">
            <CardTitle>Waiting for your review</CardTitle>
            <Button asChild size="sm" variant="ghost"><Link href="/portal/approvals">All approvals <ArrowRight /></Link></Button>
          </CardHeader>
          <CardContent>
            {approvals.length === 0 ? (
              <EmptyState compact icon={BadgeCheck} title="You're all caught up" description="New work for your review will appear here." />
            ) : (
              <ul className="divide-y divide-border">
                {approvals.slice(0, 6).map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/portal/approvals/${a.id}`} className="block truncate text-[13px] font-medium hover:text-gold">{a.title}</Link>
                      <p className="text-xs text-muted">{projectName.get(a.project_id) ?? "Project"}{a.due_date ? ` · review by ${formatDate(a.due_date)}` : ""}</p>
                    </div>
                    <ApprovalStatusBadge status={a.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="items-center">
            <CardTitle>Coming up</CardTitle>
            <Button asChild size="sm" variant="ghost"><Link href="/portal/content">Content schedule <ArrowRight /></Link></Button>
          </CardHeader>
          <CardContent>
            {content.length === 0 ? (
              <EmptyState compact icon={CalendarDays} title="Nothing scheduled in the next 30 days" description="Approved content appears here with its publish date." />
            ) : (
              <ul className="divide-y divide-border">
                {content.slice(0, 6).map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{c.title}</p>
                      <p className="text-xs text-muted">{formatDate(c.publish_date, "weekday")}{c.publish_time ? ` · ${c.publish_time.slice(0, 5)}` : ""} · {humanize(c.content_type)}</p>
                    </div>
                    <PlatformBadge platform={c.platform} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Projects</CardTitle></CardHeader>
        <CardContent>
          {summary.projects.length === 0 ? (
            <EmptyState compact icon={FolderKanban} title="No projects yet" />
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {summary.projects.map((p) => (
                <li key={p.id} className="rounded-md border border-border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{p.name}</p>
                      <p className="text-xs text-muted">{humanize(p.kind)} · {formatDate(p.start_date)} – {formatDate(p.end_date)}</p>
                    </div>
                    <ProjectStatusBadge status={p.status} />
                  </div>
                  {p.deliverables_total > 0 ? (
                    <div className="mt-3">
                      <ProgressBar value={p.deliverables_done} max={p.deliverables_total} label={`${p.name} deliverables`} />
                      <p className="tabular mt-1 text-xs text-muted">{p.deliverables_done} of {p.deliverables_total} deliverables approved or delivered</p>
                    </div>
                  ) : <p className="mt-3 text-xs text-subtle">No deliverables listed.</p>}
                </li>
              ))}
            </ul>
          )}
          {upcomingDeliverables.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-[11px] font-medium tracking-wide text-muted uppercase">Deliverables in progress</p>
              <ul className="divide-y divide-border">
                {upcomingDeliverables.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                    <span className="min-w-0 truncate">{d.title} <span className="text-muted">· {d.project_name}</span></span>
                    <span className="flex shrink-0 items-center gap-2">
                      {d.due_date && <span className="tabular text-xs text-muted">Due {formatDate(d.due_date)}</span>}
                      <DeliverableStatusBadge status={d.status} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, href, highlight }: { label: string; value: string; href: string; highlight?: boolean }) {
  return (
    <Link href={href} className={`rounded-md border bg-surface px-4 py-3 hover:border-border-strong ${highlight ? "border-gold/50" : "border-border"}`}>
      <p className="text-xs text-muted">{label}</p>
      <p className={`tabular mt-1 text-lg font-semibold ${highlight ? "text-gold" : ""}`}>{value}</p>
    </Link>
  );
}
