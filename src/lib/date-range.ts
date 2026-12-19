import { endOfMonth, format, isValid, parseISO, startOfMonth, startOfQuarter, startOfYear, subDays, subMonths, endOfQuarter } from "date-fns";

export const RANGE_PRESETS = [
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "mtd", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "qtd", label: "This quarter" },
  { key: "ytd", label: "Year to date" },
  { key: "custom", label: "Custom range" },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["key"];
export type DateRange = { from: string; to: string; preset: RangePreset; label: string };

const iso = (d: Date) => format(d, "yyyy-MM-dd");

export function presetRange(preset: Exclude<RangePreset, "custom">, today: Date): { from: Date; to: Date } {
  switch (preset) {
    case "7d": return { from: subDays(today, 6), to: today };
    case "30d": return { from: subDays(today, 29), to: today };
    case "90d": return { from: subDays(today, 89), to: today };
    case "mtd": return { from: startOfMonth(today), to: today };
    case "last_month": {
      const prev = subMonths(today, 1);
      return { from: startOfMonth(prev), to: endOfMonth(prev) };
    }
    case "qtd": return { from: startOfQuarter(today), to: today < endOfQuarter(today) ? today : endOfQuarter(today) };
    case "ytd": return { from: startOfYear(today), to: today };
  }
}

/** Parses ?range=…&from=…&to=… safely, defaulting to the last 30 days. Max span: 5 years. */
export function resolveDateRange(params: { range?: string; from?: string; to?: string }, today = new Date()): DateRange {
  const preset = RANGE_PRESETS.find((p) => p.key === params.range)?.key ?? "30d";
  if (preset === "custom") {
    const from = params.from ? parseISO(params.from) : null;
    const to = params.to ? parseISO(params.to) : null;
    if (from && to && isValid(from) && isValid(to) && from <= to && to.getTime() - from.getTime() <= 5 * 366 * 86400000) {
      return { from: iso(from), to: iso(to), preset, label: `${format(from, "d MMM yyyy")} – ${format(to, "d MMM yyyy")}` };
    }
    const r = presetRange("30d", today);
    return { from: iso(r.from), to: iso(r.to), preset: "30d", label: "Last 30 days" };
  }
  const r = presetRange(preset, today);
  return { from: iso(r.from), to: iso(r.to), preset, label: RANGE_PRESETS.find((p) => p.key === preset)!.label };
}
