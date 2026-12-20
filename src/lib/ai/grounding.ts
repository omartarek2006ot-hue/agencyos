import { Decimal } from "decimal.js";

/**
 * A check that runs after every answer: each figure the assistant states must
 * appear in the data its tools returned during the conversation (or in the
 * question itself). Figures that cannot be matched are listed under the answer
 * as "not found in AgencyOS data", so a made-up or miscalculated number is
 * visible instead of silently trusted.
 *
 * It is a heuristic, not a proof: it checks amounts, percentages, multiples
 * and any number of 4+ digits or with decimals. Small whole numbers (counts,
 * days) and years are not checked.
 */

export type Figure = { raw: string; value: Decimal; decimals: number; scale: number };

const SCALE: Record<string, number> = { k: 1e3, K: 1e3, thousand: 1e3, m: 1e6, M: 1e6, mn: 1e6, million: 1e6, b: 1e9, B: 1e9, bn: 1e9, billion: 1e9 };
const CURRENCY = /(?:EGP|USD|EUR|GBP|SAR|AED|KWD|QAR|E£|LE|\$|€|£)/;

// A number with optional thousands separators and decimals, then an optional scale word and unit.
const FIGURE = new RegExp(
  String.raw`(?<cur>${CURRENCY.source}\s?)?(?<sign>[-−])?(?<num>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)` +
  String.raw`(?:\s?(?<scale>k|K|thousand|mn|million|bn|billion|M|B)\b)?(?<unit>\s?(?:%|x\b|×|\s?${CURRENCY.source}))?`,
  "g",
);

/** Figures in a piece of text worth checking. */
export function extractFigures(text: string): Figure[] {
  const out: Figure[] = [];
  // Ignore dates (2026-12-01, 01/12/2026), times (14:30), IDs and URLs.
  const cleaned = text
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ")
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, " ")
    .replace(/\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, " ")
    .replace(/\b\d{1,2}:\d{2}\b/g, " ");
  for (const m of cleaned.matchAll(FIGURE)) {
    const g = m.groups!;
    const num = g.num.replace(/,/g, "");
    const decimals = num.includes(".") ? num.split(".")[1].length : 0;
    const scale = g.scale ? SCALE[g.scale] : 1;
    const unit = (g.unit ?? "").trim();
    const hasMoney = !!g.cur || CURRENCY.test(unit);
    const isPct = unit === "%";
    const isMultiple = unit === "x" || unit === "×";
    const plainInt = !hasMoney && !isPct && !isMultiple && decimals === 0 && scale === 1;
    const n = Number(num);
    // Counts, days, ranks and years are not checked.
    if (plainInt && (num.length < 4 || (n >= 1900 && n <= 2100))) continue;
    // "Q3", "top 5" style small numbers with no unit and no decimals are skipped above.
    let value = new Decimal(num).times(scale);
    if (g.sign) value = value.negated();
    out.push({ raw: m[0].trim(), value, decimals, scale });
  }
  return out;
}

/** Every number found in tool results (JSON) and in the user's own words. */
export function knownNumbers(sources: string[]): Decimal[] {
  const seen = new Map<string, Decimal>();
  const add = (s: string) => {
    for (const m of s.matchAll(/-?\d+(?:\.\d+)?/g)) {
      const d = new Decimal(m[0]);
      seen.set(d.toString(), d);
    }
  };
  for (const s of sources) {
    try {
      walk(JSON.parse(s), (v) => add(String(v)));
    } catch {
      add(s.replace(/(\d),(?=\d{3}\b)/g, "$1"));
    }
  }
  return [...seen.values()];
}

function walk(v: unknown, f: (leaf: string | number) => void) {
  if (v === null || v === undefined) return;
  if (typeof v === "number" || typeof v === "string") return f(v);
  if (Array.isArray(v)) return v.forEach((x) => walk(x, f));
  if (typeof v === "object") Object.values(v as Record<string, unknown>).forEach((x) => walk(x, f));
}

/** True when the figure, at the precision it was written, equals a known number. */
export function matches(fig: Figure, known: Decimal[]): boolean {
  const target = fig.value.abs();
  return known.some((k) => {
    const kv = k.abs();
    // Same value written with a scale word: "EGP 1.25M" vs 1250000.00 — compare at the shown precision.
    const shown = kv.div(fig.scale).toDecimalPlaces(fig.decimals, Decimal.ROUND_HALF_UP).times(fig.scale);
    if (shown.equals(target)) return true;
    // A figure written with more decimals than the source keeps ("12.50%" vs "12.5").
    return kv.equals(target);
  });
}

/** Figures in `answer` that match nothing in `sources`. Duplicates are reported once. */
export function unverifiedFigures(answer: string, sources: string[]): string[] {
  const known = knownNumbers(sources);
  const out = new Set<string>();
  for (const fig of extractFigures(answer)) if (!matches(fig, known)) out.add(fig.raw);
  return [...out].slice(0, 30);
}
