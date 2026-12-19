import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, parseISO, startOfMonth, startOfWeek } from "date-fns";

export const WEEK_STARTS_ON = 1 as const; // Monday
export const CAL_VIEWS = ["month", "week", "day"] as const;
export type CalView = (typeof CAL_VIEWS)[number];

export type CalItem = {
  id: string;
  /** Calendar date in the org time zone (yyyy-MM-dd). */
  date: string;
  /** Minutes from local midnight; null for all-day items. */
  startMin: number | null;
  endMin: number | null;
  /** Last day for multi-day items (yyyy-MM-dd), inclusive. */
  endDate?: string;
  title: string;
  subtitle?: string;
  href?: string;
  kind: string;
  tone: "gold" | "info" | "success" | "danger" | "warning" | "neutral";
  done?: boolean;
};

export function isoDay(d: Date) {
  return format(d, "yyyy-MM-dd");
}

/** The anchor day from ?date=, falling back to today (org time zone). */
export function anchorDate(param: string | undefined, today: string): string {
  return param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !Number.isNaN(parseISO(param).getTime()) ? param : today;
}

export function rangeFor(view: CalView, anchor: string) {
  const d = parseISO(anchor);
  if (view === "day") return { from: anchor, to: anchor };
  if (view === "week") {
    return { from: isoDay(startOfWeek(d, { weekStartsOn: WEEK_STARTS_ON })), to: isoDay(endOfWeek(d, { weekStartsOn: WEEK_STARTS_ON })) };
  }
  return {
    from: isoDay(startOfWeek(startOfMonth(d), { weekStartsOn: WEEK_STARTS_ON })),
    to: isoDay(endOfWeek(endOfMonth(d), { weekStartsOn: WEEK_STARTS_ON })),
  };
}

export function shift(view: CalView, anchor: string, dir: 1 | -1) {
  const d = parseISO(anchor);
  return isoDay(view === "month" ? addMonths(d, dir) : view === "week" ? addWeeks(d, dir) : addDays(d, dir));
}

export function daysIn(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = parseISO(from); isoDay(d) <= to; d = addDays(d, 1)) out.push(isoDay(d));
  return out;
}

export function titleFor(view: CalView, anchor: string) {
  const d = parseISO(anchor);
  if (view === "month") return format(d, "MMMM yyyy");
  if (view === "day") return format(d, "EEEE d MMMM yyyy");
  const { from, to } = rangeFor("week", anchor);
  const a = parseISO(from), b = parseISO(to);
  return a.getMonth() === b.getMonth() ? `${format(a, "d")} – ${format(b, "d MMMM yyyy")}` : `${format(a, "d MMM")} – ${format(b, "d MMM yyyy")}`;
}

/** Items that touch a given day (multi-day items repeat on each day). */
export function itemsOn(items: CalItem[], day: string) {
  return items.filter((i) => i.date === day || (i.endDate && i.date <= day && i.endDate >= day));
}

export function minutesLabel(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
