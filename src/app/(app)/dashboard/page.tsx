import type { Metadata } from "next";
import { differenceInCalendarDays, format, formatDistanceToNowStrict, parseISO } from "date-fns";
import {
  Users, FolderKanban, CheckCircle2, ListTodo, AlarmClock, Wallet, Receipt, CalendarClock,
  Activity, CalendarDays, UsersRound, Flag,
} from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { resolveDateRange } from "@/lib/date-range";
import { formatInTz, todayInTz } from "@/lib/tz";
import { formatMoney, toDecimal } from "@/lib/money";
import { cn, humanize } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState } from "@/components/shared/empty-state";
import { PriorityBadge, ProjectStatusBadge, TaskStatusBadge } from "@/components/shared/status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/misc";
import { getDashboard, getQuickCreateOptions, type ActivityItem } from "@/features/dashboard/queries";
import { DateRangeFilter } from "@/features/dashboard/date-range-filter";
import { QuickActions } from "@/features/dashboard/quick-actions";
import { RevenueChart } from "@/features/dashboard/revenue-chart";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireContext("dashboard.view");
  const sp = await searchParams;
  const pick = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const tz = ctx.organization.timezone;
  const range = resolveDateRange({ range: pick("range"), from: pick("from"), to: pick("to") }, todayInTz(tz));

  const [{ summary: s, activity }, options] = await Promise.all([getDashboard(ctx, range), getQuickCreateOptions(ctx)]);
  const p = ctx.permissions;
  const cur = s.base_currency;
  const canBilling = p.has("invoices.read");
  const firstName = ctx.profile.full_name.split(" ")[0];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={ctx.organization.name}
        title={firstName ? `Good to see you, ${firstName}` : "Dashboard"}
        description={`Agency overview · ${range.label} · ${format(parseISO(s.today), "EEEE d MMMM yyyy")}`}
        actions={<DateRangeFilter range={range} />}
      />

      <QuickActions
        options={options}
        can={{
          client: p.has("clients.write"),
          project: p.has("projects.write") && p.has("clients.read"),
          task: p.has("tasks.write"),
          expense: p.has("finance.write"),
          invoice: p.has("invoices.write"),
        }}
      />

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 md:grid-cols-4 [&>*]:min-w-0">
        <StatCard label="Active clients" icon={Users} value={s.clients.active} restricted={!p.has("clients.read")}
          hint={`${s.clients.new_in_range} new in range · ${s.clients.total} total`} href="/clients" />
        <StatCard label="Active projects" icon={FolderKanban} value={s.projects.active} restricted={!p.has("projects.read")}
          hint={`${s.projects.planning} in planning`} href="/projects" />
        <StatCard label="Completed projects" icon={CheckCircle2} tone="success" value={s.projects.completed_in_range}
          restricted={!p.has("projects.read")} hint={`In range · ${s.projects.completed_total} all time`} href="/projects" />
        <StatCard label="Pending tasks" icon={ListTodo} value={s.tasks.pending} restricted={!p.has("tasks.read")}
          hint={`${s.tasks.blocked} blocked · ${s.tasks.completed_in_range} done in range`} href="/tasks" />
        <StatCard label="Overdue tasks" icon={AlarmClock} tone={s.tasks.overdue > 0 ? "danger" : "default"} value={s.tasks.overdue}
          restricted={!p.has("tasks.read")} hint={s.tasks.overdue > 0 ? "Past their due date" : "Nothing overdue"} href="/tasks" />
        <StatCard label="Upcoming deadlines" icon={CalendarClock} value={s.deadlines.length} hint="Next 14 days" />
        <StatCard label="Revenue collected" icon={Wallet} tone="gold" restricted={!canBilling}
          value={formatMoney(s.billing.collected_in_range, cur, { compact: toDecimal(s.billing.collected_in_range).gte(1e6) })}
          hint={`Invoiced in range: ${formatMoney(s.billing.invoiced_in_range, cur, { compact: true })}`} href="/finance/invoices" />
        <StatCard label="Outstanding payments" icon={Receipt} restricted={!canBilling}
          tone={toDecimal(s.billing.overdue).gt(0) ? "danger" : "default"}
          value={formatMoney(s.billing.outstanding, cur, { compact: toDecimal(s.billing.outstanding).gte(1e6) })}
          hint={toDecimal(s.billing.overdue).gt(0)
            ? `${formatMoney(s.billing.overdue, cur, { compact: true })} overdue · ${s.billing.outstanding_count} invoices`
            : `${s.billing.outstanding_count} open invoices`} href="/finance/invoices" />
      </section>

      <div className="grid gap-4 xl:grid-cols-3 [&>*]:min-w-0">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Agency revenue collected</CardTitle>
              <CardDescription>
                MUSE billing receipts per month, in {cur} at the rate frozen on each payment. Excludes campaign advertising revenue.
              </CardDescription>
            </div>
            {canBilling && <Badge tone="success">Actual</Badge>}
          </CardHeader>
          <CardContent>
            {canBilling ? (
              <RevenueChart data={s.billing.monthly} currency={cur} />
            ) : (
              <EmptyState icon={Wallet} compact title="Restricted" description="Your role doesn't include access to billing figures." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Upcoming meetings</CardTitle>
              <CardDescription>Meetings, shoots and approvals · next 14 days</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {s.meetings.length === 0 ? (
              <EmptyState icon={CalendarDays} compact title="Nothing scheduled" description="Meetings and shoots added to the calendar appear here." />
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {s.meetings.map((m) => {
                  return (
                    <li key={m.id} className="flex gap-3 py-2.5 first:pt-0 last:pb-0">
                      <div className="flex w-11 shrink-0 flex-col items-center rounded-md border border-border bg-surface-2 py-1">
                        <span className="text-[10px] text-muted uppercase">{formatInTz(m.starts_at, tz, "monthShort")}</span>
                        <span className="tabular text-sm leading-tight font-semibold">{formatInTz(m.starts_at, tz, "day")}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium">{m.title}</p>
                        <p className="truncate text-xs text-muted">
                          {m.all_day ? "All day" : formatInTz(m.starts_at, tz, "weekdayTime")} · {humanize(m.type)}
                          {m.client ? ` · ${m.client}` : ""}
                          {m.location ? ` · ${m.location}` : ""}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3 [&>*]:min-w-0">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Upcoming deadlines</CardTitle>
              <CardDescription>Open tasks and project end dates · next 14 days</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="px-0 pb-2">
            {s.deadlines.length === 0 ? (
              <EmptyState icon={Flag} compact title="No deadlines in the next two weeks" />
            ) : (
              <ul className="divide-y divide-border">
                {s.deadlines.slice(0, 10).map((d) => {
                  const days = differenceInCalendarDays(parseISO(d.date), parseISO(s.today));
                  return (
                    <li key={`${d.kind}-${d.id}`} className="flex items-center gap-3 px-5 py-2.5">
                      <span className={cn("tabular w-16 shrink-0 text-xs", days <= 1 ? "text-warning" : "text-muted")}>
                        {days === 0 ? "Today" : days === 1 ? "Tomorrow" : format(parseISO(d.date), "EEE d MMM")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium">{d.title}</p>
                        <p className="truncate text-xs text-muted">
                          {d.kind === "project" ? "Project end" : "Task"}
                          {d.client ? ` · ${d.client}` : ""}
                          {d.assignee ? ` · ${d.assignee}` : ""}
                        </p>
                      </div>
                      <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                        <PriorityBadge priority={d.priority} />
                        {d.kind === "task" ? <TaskStatusBadge status={d.status} /> : <ProjectStatusBadge status={d.status} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent activity</CardTitle>
              <CardDescription>Latest changes across the workspace</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {activity.length === 0 ? (
              <EmptyState icon={Activity} compact title="No activity yet" description="Changes to clients, projects, tasks and events show up here." />
            ) : (
              <ul className="flex flex-col gap-3">
                {activity.map((a) => (
                  <li key={a.id} className="flex gap-2.5">
                    <Avatar name={a.actor?.full_name || "System"} src={a.actor?.avatar_url} size={24} className="mt-0.5" />
                    <div className="min-w-0 text-[13px] leading-snug">
                      <p className="text-foreground/90">
                        <span className="font-medium">{a.actor?.full_name || "System"}</span> {describeActivity(a)}
                      </p>
                      <p className="mt-0.5 text-xs text-subtle">{formatDistanceToNowStrict(parseISO(a.created_at), { addSuffix: true })}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Team workload</CardTitle>
            <CardDescription>Open tasks per team member, with estimated hours against weekly capacity</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {s.workload.length === 0 ? (
            <EmptyState icon={UsersRound} compact title="No team members yet" />
          ) : (
            <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
              {s.workload.map((w) => {
                const est = toDecimal(w.estimated_hours);
                const cap = toDecimal(w.capacity_hours);
                const pct = cap.isZero() ? 0 : Math.min(100, est.div(cap).times(100).toNumber());
                const over = !cap.isZero() && est.gt(cap);
                return (
                  <li key={w.user_id} className="flex items-center gap-3">
                    <Avatar name={w.name} src={w.avatar_url} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[13px] font-medium">
                          {w.name}
                          {!w.available && <span className="ml-2 text-xs font-normal text-warning">Unavailable</span>}
                        </p>
                        <p className="tabular shrink-0 text-xs text-muted">
                          {w.open} open{w.overdue > 0 && <span className="text-danger"> · {w.overdue} overdue</span>}
                        </p>
                      </div>
                      <div
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3"
                        role="meter"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(pct)}
                        aria-label={`${w.name}: ${est.toString()} of ${cap.toString()} hours`}
                      >
                        <div className={cn("h-full rounded-full", over ? "bg-danger" : "bg-chart-1")} style={{ width: `${pct}%` }} />
                      </div>
                      <p className="mt-1 text-[11px] text-subtle">
                        {w.job_title ? `${w.job_title} · ` : ""}
                        {est.toString()}h estimated / {cap.toString()}h weekly capacity{over ? " · over capacity" : ""}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function describeActivity(a: ActivityItem) {
  const label = a.entity_label ? <span className="font-medium">“{a.entity_label}”</span> : null;
  const type = a.entity_type;
  switch (a.verb) {
    case "created": return <>created {type} {label}</>;
    case "deleted": return <>deleted {type} {label}</>;
    case "completed": return <>completed {type} {label}</>;
    case "status_changed":
      return <>moved {type} {label} to <span className="text-gold">{humanize(a.metadata?.to ?? "")}</span></>;
    default: return <>updated {type} {label}</>;
  }
}
