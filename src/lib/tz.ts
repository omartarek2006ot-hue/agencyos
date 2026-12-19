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
