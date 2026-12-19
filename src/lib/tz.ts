/**
 * Time-zone aware formatting. Server Components render on a machine whose
 * clock is usually UTC; everything user-facing is shown in the organization's
 * time zone instead.
 */
const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(timeZone: string, options: Intl.DateTimeFormatOptions) {
  const key = timeZone + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, ...options });
    cache.set(key, f);
  }
  return f;
}

export function parts(date: Date | string, timeZone: string) {
  const d = typeof date === "string" ? new Date(date) : date;
  const p = Object.fromEntries(
    fmt(timeZone, {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      second: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return p as Record<"year" | "month" | "day" | "hour" | "minute" | "second" | "weekday", string>;
}

/** Calendar date (yyyy-MM-dd) of an instant in a time zone. */
export function isoDateInTz(date: Date | string, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** A local Date whose Y/M/D equal "today" in the given time zone (for date-fns range math). */
export function todayInTz(timeZone: string, now = new Date()): Date {
  const [y, m, d] = isoDateInTz(now, timeZone).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatInTz(date: Date | string, timeZone: string, style: "date" | "datetime" | "time" | "weekdayTime" | "monthShort" | "day" | "datetimeSeconds"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  switch (style) {
    case "date": return fmt(timeZone, { day: "numeric", month: "short", year: "numeric" }).format(d);
    case "datetime": return fmt(timeZone, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    case "datetimeSeconds": return fmt(timeZone, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(d);
    case "time": return fmt(timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    case "weekdayTime": return fmt(timeZone, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    case "monthShort": return fmt(timeZone, { month: "short" }).format(d);
    case "day": return fmt(timeZone, { day: "numeric" }).format(d);
  }
}

/**
 * Formats a calendar date ("yyyy-MM-dd", no time) exactly as stored — it is
 * not an instant, so no time-zone conversion applies.
 */
export function formatDate(date: string | null | undefined, style: "date" | "short" | "weekday" = "date"): string {
  if (!date) return "—";
  const d = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return "—";
  switch (style) {
    case "date": return fmt("UTC", { day: "numeric", month: "short", year: "numeric" }).format(d);
    case "short": return fmt("UTC", { day: "numeric", month: "short" }).format(d);
    case "weekday": return fmt("UTC", { weekday: "short", day: "numeric", month: "short" }).format(d);
  }
}

/** Whole days from `from` to `to` (both "yyyy-MM-dd"). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86400000);
}

/** Offset (ms) of a time zone from UTC at a given instant. */
function offsetMs(ts: number, timeZone: string): number {
  const p = parts(new Date(ts), timeZone);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/**
 * The instant at which a wall-clock date and time ("yyyy-MM-dd", "HH:mm")
 * occurs in `timeZone`. Handles DST: a time skipped by a spring-forward
 * gap resolves to the instant just after the gap.
 */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const first = offsetMs(wall, timeZone);
  let utc = wall - first;
  const second = offsetMs(utc, timeZone);
  if (second !== first) {
    // Offset changed between the guess and the result: prefer the second
    // offset if it is self-consistent; otherwise the wall time is in a gap.
    const alt = wall - second;
    if (offsetMs(alt, timeZone) === second) utc = alt;
  }
  return new Date(utc);
}

/** Minutes after local midnight of an instant in a time zone. */
export function minutesInTz(date: Date | string, timeZone: string): number {
  const p = parts(date, timeZone);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** "HH:mm" of an instant in a time zone. */
export function timeInTz(date: Date | string, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}
