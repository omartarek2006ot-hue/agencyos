import Link from "next/link";
import { format, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { daysIn, itemsOn, minutesLabel, rangeFor, type CalItem } from "./calendar-utils";

const TONE: Record<CalItem["tone"], string> = {
  gold: "border-l-gold bg-gold-soft text-gold",
  info: "border-l-info bg-info-soft text-info",
  success: "border-l-success bg-success-soft text-success",
  danger: "border-l-danger bg-danger-soft text-danger",
  warning: "border-l-warning bg-warning-soft text-warning",
  neutral: "border-l-subtle bg-surface-3 text-muted",
};

export function itemClass(tone: CalItem["tone"]) {
  return TONE[tone];
}

/** Month view: weeks × 7 days, up to `maxPerDay` items per cell with a "+N more" link to the day view. */
export function MonthGrid({
  anchor,
  today,
  items,
  dayHref,
  maxPerDay = 3,
}: {
  anchor: string;
  today: string;
  items: CalItem[];
  dayHref: (day: string) => string;
  maxPerDay?: number;
}) {
  const { from, to } = rangeFor("month", anchor);
  const days = daysIn(from, to);
  const month = anchor.slice(0, 7);
  const weekdays = days.slice(0, 7).map((d) => format(parseISO(d), "EEE"));
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[720px]" role="grid" aria-label={format(parseISO(anchor), "MMMM yyyy")}>
        <div className="grid grid-cols-7 border-b border-border" role="row">
          {weekdays.map((w) => <div key={w} role="columnheader" className="px-2 py-2 text-[11px] font-medium tracking-wide text-subtle uppercase">{w}</div>)}
        </div>
        {Array.from({ length: days.length / 7 }, (_, w) => (
          <div key={w} className="grid grid-cols-7 border-b border-border last:border-b-0" role="row">
            {days.slice(w * 7, w * 7 + 7).map((day) => {
              const list = itemsOn(items, day).sort((a, b) => (a.startMin ?? -1) - (b.startMin ?? -1));
              const outside = day.slice(0, 7) !== month;
              const isToday = day === today;
              return (
                <div key={day} role="gridcell" aria-label={`${format(parseISO(day), "EEEE d MMMM")}${list.length ? `, ${list.length} item${list.length === 1 ? "" : "s"}` : ""}`}
                  className={cn("flex min-h-28 min-w-0 flex-col gap-1 border-r border-border p-1.5 last:border-r-0", outside && "bg-surface-2/30")}>
                  <Link href={dayHref(day)} className={cn(
                    "tabular self-start rounded px-1.5 text-xs leading-5 hover:bg-surface-3",
                    isToday ? "bg-gold font-semibold text-[#17140e] hover:bg-gold-strong" : outside ? "text-subtle" : "text-muted",
                  )} aria-label={`Open ${format(parseISO(day), "d MMMM")}`}>
                    {format(parseISO(day), "d")}
                  </Link>
                  {list.slice(0, maxPerDay).map((i) => <ItemChip key={`${i.id}-${day}`} item={i} />)}
                  {list.length > maxPerDay && (
                    <Link href={dayHref(day)} className="px-1 text-[11px] text-muted hover:text-foreground">+{list.length - maxPerDay} more</Link>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ItemChip({ item }: { item: CalItem }) {
  const body = (
    <>
      {item.startMin !== null && <span className="tabular mr-1 opacity-80">{minutesLabel(item.startMin)}</span>}
      <span className={cn(item.done && "line-through opacity-70")}>{item.title}</span>
    </>
  );
  const cls = cn("block truncate rounded-sm border-l-2 px-1.5 py-0.5 text-[11px] leading-4", TONE[item.tone]);
  return item.href ? (
    <Link href={item.href} scroll={false} className={cn(cls, "hover:brightness-125")} title={item.subtitle ? `${item.title} · ${item.subtitle}` : item.title}>{body}</Link>
  ) : (
    <span className={cls} title={item.title}>{body}</span>
  );
}
