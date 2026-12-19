import type { Metadata } from "next";
import Link from "next/link";
import { addMonths, format, parseISO } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, List, PenSquare } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { formatDate, isoDateInTz } from "@/lib/tz";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ClearFilters, FilterBar, FilterSelect, SearchBox } from "@/components/shared/list-controls";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, humanize } from "@/lib/utils";
import { one, type SearchParams } from "@/lib/list-params";
import { MonthGrid } from "@/features/calendar/month-grid";
import { rangeFor, type CalItem } from "@/features/calendar/calendar-utils";
import { getStudioOptions, listContent, parseContentParams } from "@/features/studio/queries";
import { CONTENT_PLATFORMS, CONTENT_STATUSES, platformLabel } from "@/features/studio/schema";
import { ContentStatusBadge, PlatformBadge } from "@/features/studio/badges";
import { ContentActions, ContentFromUrl, ContentStatusSelect, NewContentButton } from "@/features/studio/content-form";

export const metadata: Metadata = { title: "Content Planner" };

const VIEWS = [
  { key: "calendar", label: "Calendar", icon: CalendarDays },
  { key: "list", label: "List", icon: List },
] as const;

const TONE: Record<string, CalItem["tone"]> = {
  idea: "neutral", drafting: "info", in_review: "gold", changes_requested: "warning",
  approved: "success", scheduled: "info", published: "success", cancelled: "neutral",
};

function hrefWith(raw: SearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v && k !== "item" && k !== "new") next.set(k, v);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return qs ? `/studio/content?${qs}` : "/studio/content";
}

export default async function ContentPlannerPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("creative.read");
  const raw = await searchParams;
  const p = parseContentParams(raw);
  const canWrite = ctx.permissions.has("creative.write");
  const canReview = ctx.permissions.has("approvals.review");
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const anchor = p.month ? `${p.month}-01` : today;
  const month = parseISO(anchor);
  const monthStart = format(month, "yyyy-MM-01");
  const monthEnd = format(addMonths(parseISO(monthStart), 1), "yyyy-MM-dd");
  const grid = rangeFor("month", anchor);
  const [options, rows] = await Promise.all([
    getStudioOptions(ctx),
    listContent(ctx, p, p.view === "calendar" ? grid.from : monthStart, p.view === "calendar" ? grid.to : monthEnd),
  ]);
  const inMonth = rows.filter((r) => r.publish_date >= monthStart && r.publish_date < monthEnd);
  const filterKeys = ["q", "client", "platform", "status", "assignee"];
  const filtered = filterKeys.some((k) => (p as Record<string, unknown>)[k]);

  const itemParam = one(raw, "item");
  const newParam = one(raw, "new");
  const openItem = canWrite && itemParam ? rows.find((r) => r.id === itemParam) : undefined;
  const openNew = canWrite && newParam && /^\d{4}-\d{2}-\d{2}$/.test(newParam) ? newParam : undefined;

  const published = inMonth.filter((r) => r.status === "published").length;
  const awaiting = inMonth.filter((r) => r.status === "in_review" || r.status === "changes_requested").length;
  const ready = inMonth.filter((r) => r.status === "approved" || r.status === "scheduled").length;

  const items: CalItem[] = rows.map((r) => ({
    id: r.id,
    date: r.publish_date,
    startMin: r.publish_time ? Number(r.publish_time.slice(0, 2)) * 60 + Number(r.publish_time.slice(3, 5)) : null,
    endMin: null,
    title: r.title,
    subtitle: `${platformLabel(r.platform)} · ${r.client?.name ?? ""} · ${humanize(r.status)}`,
    href: canWrite ? hrefWith(raw, { item: r.id }) : undefined,
    kind: "content",
    tone: TONE[r.status] ?? "neutral",
    done: r.status === "cancelled",
  }));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Creative Studio"
        title="Content Planner"
        description="The monthly content calendar for every client: platform, format, caption, creator and status."
        actions={canWrite ? <NewContentButton options={options} canReview={canReview} /> : null}
      />

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <nav aria-label="Content views" className="inline-flex w-fit rounded-md border border-border bg-surface p-0.5">
          {VIEWS.map((v) => {
            const active = p.view === v.key;
            return (
              <Link key={v.key} href={hrefWith(raw, { view: v.key === "calendar" ? null : v.key })} aria-current={active ? "page" : undefined}
                className={cn("inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium", active ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}>
                <v.icon className="size-3.5" aria-hidden /> {v.label}
              </Link>
            );
          })}
        </nav>
        <FilterBar>
          <SearchBox placeholder="Search titles and captions" className="sm:w-56" />
          <FilterSelect label="Client" param="client" allLabel="All clients" className="sm:w-40" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
          <FilterSelect label="Platform" param="platform" allLabel="All platforms" className="sm:w-36" options={CONTENT_PLATFORMS.map((x) => ({ value: x, label: platformLabel(x) }))} />
          <FilterSelect label="Status" param="status" allLabel="Any status" className="sm:w-40" options={CONTENT_STATUSES.map((x) => ({ value: x, label: humanize(x) }))} />
          <FilterSelect label="Creator" param="assignee" allLabel="Any creator" className="sm:w-40"
            options={[{ value: "me", label: "Assigned to me" }, ...options.members.map((m) => ({ value: m.id, label: m.name }))]} />
          <ClearFilters params={filterKeys} />
        </FilterBar>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="text-sm font-semibold">{format(month, "MMMM yyyy")}</h2>
            <p className="text-xs text-muted">
              <span className="tabular text-foreground">{inMonth.length}</span> planned ·{" "}
              <span className="tabular text-foreground">{awaiting}</span> in review ·{" "}
              <span className="tabular text-foreground">{ready}</span> ready ·{" "}
              <span className="tabular text-foreground">{published}</span> published
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button asChild size="icon-sm" variant="secondary"><Link href={hrefWith(raw, { month: format(addMonths(month, -1), "yyyy-MM") })} aria-label="Previous month"><ChevronLeft /></Link></Button>
            <Button asChild size="sm" variant="secondary"><Link href={hrefWith(raw, { month: null })}>This month</Link></Button>
            <Button asChild size="icon-sm" variant="secondary"><Link href={hrefWith(raw, { month: format(addMonths(month, 1), "yyyy-MM") })} aria-label="Next month"><ChevronRight /></Link></Button>
          </div>
        </div>

        {p.view === "calendar" ? (
          <>
            <MonthGrid anchor={anchor} today={today} items={items} maxPerDay={4}
              dayHref={(day) => (canWrite ? hrefWith(raw, { new: day }) : `/calendar?view=day&date=${day}`)} />
            <p className="border-t border-border px-4 py-2.5 text-xs text-subtle">
              {canWrite ? "Click a day number to plan content on that day, or an item to edit it. " : ""}Times are in {ctx.organization.timezone}.
              {filtered && inMonth.length === 0 ? " No content matches these filters this month." : ""}
            </p>
          </>
        ) : inMonth.length === 0 ? (
          <EmptyState
            icon={PenSquare}
            title={filtered ? "No content matches these filters" : "Nothing planned this month"}
            description={filtered ? "Try a different search or clear the filters." : "Plan posts, reels and articles for your clients."}
            action={!filtered && canWrite ? <NewContentButton options={options} canReview={canReview} /> : undefined}
          />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>Publish</TH>
                <TH>Content</TH>
                <TH>Client</TH>
                <TH>Creator</TH>
                <TH>Status</TH>
                {canWrite && <TH className="w-10"><span className="sr-only">Actions</span></TH>}
              </TR>
            </THead>
            <TBody>
              {inMonth.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap">
                    <span className="tabular">{formatDate(r.publish_date, "weekday")}</span>
                    {r.publish_time && <span className="tabular ml-1.5 text-muted">{r.publish_time.slice(0, 5)}</span>}
                  </TD>
                  <TD className="min-w-56">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PlatformBadge platform={r.platform} />
                      <span className="text-xs text-muted">{humanize(r.content_type)}</span>
                    </div>
                    <p className="mt-1 font-medium">{r.title}</p>
                    {r.caption && <p className="mt-0.5 line-clamp-2 max-w-md text-xs text-muted">{r.caption}</p>}
                  </TD>
                  <TD>
                    <Link href={`/clients/${r.client_id}`} className="hover:text-gold">{r.client?.name}</Link>
                    {r.project && <p className="text-xs text-muted">{r.project.name}</p>}
                  </TD>
                  <TD className="text-muted">{r.assignee?.full_name ?? "Unassigned"}</TD>
                  <TD>
                    {canWrite ? <ContentStatusSelect id={r.id} status={r.status} title={r.title} canReview={canReview} /> : <ContentStatusBadge status={r.status} />}
                  </TD>
                  {canWrite && <TD><ContentActions item={r} options={options} canReview={canReview} /></TD>}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {(openItem || openNew) && <ContentFromUrl key={openItem?.id ?? openNew} item={openItem} newDate={openNew} options={options} canReview={canReview} />}
    </div>
  );
}
