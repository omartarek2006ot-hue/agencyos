import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ClearFilters, FilterBar, FilterSelect } from "@/components/shared/list-controls";
import { isoDateInTz, minutesInTz } from "@/lib/tz";
import { cn } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { CAL_VIEWS, daysIn, minutesLabel, shift, titleFor, type CalItem } from "@/features/calendar/calendar-utils";
import { MonthGrid, itemClass } from "@/features/calendar/month-grid";
import { TimeGrid } from "@/features/calendar/time-grid";
import { calendarItems, eventTone, getEvent, parseCalendarParams } from "@/features/calendar/queries";
import { EVENT_TYPES, EVENT_TYPE_LABELS } from "@/features/calendar/schema";
import { EventDialog, NewEventButton } from "@/features/calendar/event-form";

export const metadata: Metadata = { title: "Calendar" };

const VIEW_LABELS = { month: "Month", week: "Week", day: "Day" } as const;

function hrefWith(raw: SearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v) next.set(k, v);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return qs ? `/calendar?${qs}` : "/calendar";
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("calendar.read");
  const raw = await searchParams;
  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const p = parseCalendarParams(raw, today);
  const base = { ...raw, event: undefined };
  const [{ items, events, from, to }, options] = await Promise.all([
    calendarItems(ctx, p, (id) => hrefWith(base, { event: id })),
    getQuickCreateOptions(ctx),
  ]);
  const openEvent = p.event ? events.find((e) => e.id === p.event) ?? (await getEvent(ctx, p.event)) : null;
  const canWrite = ctx.permissions.has("calendar.write");
  const dayHref = (day: string) => hrefWith(base, { view: "day", date: day });
  const nowMin = minutesInTz(new Date(), tz);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Operations"
        title="Calendar"
        description="Meetings, shoots, launches, publishing, approvals and every deadline in one place."
        actions={canWrite ? <NewEventButton options={options} timeZone={tz} defaults={{ date: p.view === "month" ? undefined : p.date }} /> : null}
      />

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Calendar views" className="inline-flex rounded-md border border-border bg-surface p-0.5">
            {CAL_VIEWS.map((v) => (
              <Link key={v} href={hrefWith(base, { view: v === "month" ? null : v })} aria-current={p.view === v ? "page" : undefined}
                className={cn("rounded px-3 py-1.5 text-[13px] font-medium", p.view === v ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}>
                {VIEW_LABELS[v]}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1">
            <Button asChild size="icon-sm" variant="secondary">
              <Link href={hrefWith(base, { date: shift(p.view, p.date, -1) })} aria-label={`Previous ${p.view}`}><ChevronLeft /></Link>
            </Button>
            <Button asChild size="sm" variant="secondary">
              <Link href={hrefWith(base, { date: null })}>Today</Link>
            </Button>
            <Button asChild size="icon-sm" variant="secondary">
              <Link href={hrefWith(base, { date: shift(p.view, p.date, 1) })} aria-label={`Next ${p.view}`}><ChevronRight /></Link>
            </Button>
          </div>
          <h2 className="ml-1 text-sm font-semibold" aria-live="polite">{titleFor(p.view, p.date)}</h2>
        </div>
        <FilterBar>
          <FilterSelect label="Show" param="show" allLabel="Everything" className="sm:w-40"
            options={[
              ...(ctx.permissions.has("calendar.read") ? [{ value: "events", label: "Events only" }] : []),
              ...(ctx.permissions.has("tasks.read") ? [{ value: "tasks", label: "Task deadlines" }] : []),
              ...(ctx.permissions.has("projects.read") ? [{ value: "projects", label: "Project dates" }] : []),
              ...(ctx.permissions.has("creative.read") ? [{ value: "studio", label: "Creative studio" }] : []),
            ]} />
          <FilterSelect label="Event type" param="type" allLabel="All event types" className="sm:w-48"
            options={EVENT_TYPES.map((t) => ({ value: t, label: EVENT_TYPE_LABELS[t] }))} />
          <FilterSelect label="Whose" param="mine" allLabel="Everyone" className="sm:w-36" options={[{ value: "1", label: "Only mine" }]} />
          <ClearFilters params={["show", "type", "mine"]} />
        </FilterBar>
      </div>

      <Card>
        {p.view === "month" ? (
          <MonthGrid anchor={p.date} today={today} items={items} dayHref={dayHref} maxPerDay={3} />
        ) : (
          <TimeGrid days={p.view === "week" ? daysIn(from, to) : [p.date]} items={items} today={today} nowMin={nowMin} dayHref={dayHref} />
        )}
        {p.view === "day" && <DayAgenda items={items} day={p.date} />}
      </Card>

      <Legend />

      <EventDialog event={openEvent} closeHref={hrefWith(base, {})} canWrite={canWrite} options={options} timeZone={tz} />
    </div>
  );
}

const DOT: Record<CalItem["tone"], string> = {
  gold: "bg-gold", info: "bg-info", success: "bg-success", danger: "bg-danger", warning: "bg-warning", neutral: "bg-subtle",
};

function DayAgenda({ items, day }: { items: CalItem[]; day: string }) {
  const list = items.filter((i) => i.date === day || (i.endDate && i.date <= day && i.endDate >= day))
    .sort((a, b) => (a.startMin ?? -1) - (b.startMin ?? -1));
  return (
    <div className="border-t border-border px-5 py-4">
      <h3 className="mb-2 text-xs font-medium tracking-wide text-subtle uppercase">Agenda</h3>
      {list.length === 0 ? (
        <p className="text-[13px] text-subtle">Nothing scheduled for this day.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {list.map((i) => (
            <li key={i.id} className="flex items-start gap-3 text-[13px]">
              <span className="tabular w-24 shrink-0 text-muted">
                {i.startMin === null ? "All day" : minutesLabel(i.startMin)}
              </span>
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[i.tone])} aria-hidden />
              <span className="min-w-0">
                {i.href ? <Link href={i.href} scroll={false} className={cn("font-medium hover:text-gold", i.done && "line-through opacity-70")}>{i.title}</Link> : <span className="font-medium">{i.title}</span>}
                {i.subtitle && <span className="block text-xs text-muted">{i.subtitle}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Legend() {
  const entries: { label: string; tone: CalItem["tone"] }[] = [
    { label: "Meeting", tone: eventTone("meeting") },
    { label: "Launch / approval", tone: eventTone("campaign_launch") },
    { label: "Shoot / production", tone: eventTone("photo_session") },
    { label: "Publishing", tone: eventTone("content_publishing") },
    { label: "Deadline / overdue", tone: "danger" },
    { label: "Task deadline", tone: "neutral" },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted" aria-label="Legend">
      {entries.map((e) => (
        <li key={e.label} className="flex items-center gap-1.5">
          <span className={cn("inline-block h-3 w-3 rounded-sm border-l-2", itemClass(e.tone))} aria-hidden /> {e.label}
        </li>
      ))}
      <li className="text-subtle">Completed items are struck through. Project due dates show in amber.</li>
    </ul>
  );
}
