import Decimal from "decimal.js";

/**
 * Simple, explainable monthly forecasts (decimal.js, never floats):
 *  - linear_trend: least-squares line through the history, extended forward;
 *  - average: the historical monthly mean, flat.
 * The range is ±1.28 standard deviations of the history's residuals (roughly an 80% band
 * if months vary randomly around the line). It is a rough guide, not a guarantee.
 */
export type ForecastMethod = "linear_trend" | "average";
export const FORECAST_METRICS = ["net_revenue", "ad_spend", "total_costs", "agency_invoiced", "collected"] as const;
export type ForecastMetric = (typeof FORECAST_METRICS)[number];

export type ForecastPoint = { period: string; expected: string; lower: string; upper: string };
export type SeriesForecast = { enough: boolean; points: ForecastPoint[]; trendPerMonth: string | null; historyMean: string | null };

export const MIN_HISTORY = 3;
const Z = new Decimal("1.28");

/** "2026-11" + 2 -> "2027-01" */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** The `months` full calendar months before the month of `today` (YYYY-MM-DD), oldest first. */
export function historyWindow(today: string, months: number): { from: string; to: string; periods: string[] } {
  const current = today.slice(0, 7);
  const first = addMonths(current, -months);
  const last = addMonths(current, -1);
  const [ly, lm] = last.split("-").map(Number);
  const lastDay = new Date(Date.UTC(ly, lm, 0)).getUTCDate();
  return { from: `${first}-01`, to: `${last}-${String(lastDay).padStart(2, "0")}`, periods: Array.from({ length: months }, (_, i) => addMonths(first, i)) };
}

export function forecastSeries(
  history: (string | number)[],
  opts: { method: ForecastMethod; horizon: number; growthPct?: string | number; startPeriod: string },
): SeriesForecast {
  const y = history.map((v) => new Decimal(v || 0));
  const n = y.length;
  if (n < MIN_HISTORY || y.every((v) => v.isZero())) return { enough: false, points: [], trendPerMonth: null, historyMean: n ? Decimal.sum(...y).div(n).toFixed(2) : null };
  const mean = Decimal.sum(...y).div(n);
  let a = mean;
  let b = new Decimal(0);
  let sigma: Decimal;
  if (opts.method === "linear_trend") {
    const xm = new Decimal(n - 1).div(2);
    let sxy = new Decimal(0), sxx = new Decimal(0);
    y.forEach((v, i) => { const dx = new Decimal(i).minus(xm); sxy = sxy.plus(dx.times(v.minus(mean))); sxx = sxx.plus(dx.times(dx)); });
    b = sxx.isZero() ? new Decimal(0) : sxy.div(sxx);
    a = mean.minus(b.times(xm));
    const ss = y.reduce((acc, v, i) => acc.plus(v.minus(a.plus(b.times(i))).pow(2)), new Decimal(0));
    sigma = n > 2 ? ss.div(n - 2).sqrt() : new Decimal(0);
  } else {
    const ss = y.reduce((acc, v) => acc.plus(v.minus(mean).pow(2)), new Decimal(0));
    sigma = ss.div(n - 1).sqrt();
  }
  const factor = new Decimal(1).plus(new Decimal(opts.growthPct || 0).div(100));
  const points: ForecastPoint[] = [];
  for (let k = 1; k <= opts.horizon; k++) {
    const raw = a.plus(b.times(n - 1 + k)).times(factor);
    const spread = Z.times(sigma).times(factor.abs());
    const expected = Decimal.max(raw, 0);
    points.push({
      period: addMonths(opts.startPeriod, k - 1),
      expected: expected.toFixed(2),
      lower: Decimal.max(raw.minus(spread), 0).toFixed(2),
      upper: Decimal.max(raw.plus(spread), 0).toFixed(2),
    });
  }
  return { enough: true, points, trendPerMonth: opts.method === "linear_trend" ? b.toFixed(2) : null, historyMean: mean.toFixed(2) };
}

/**
 * Campaign pacing: projects total spend at the end date from spend so far, assuming the
 * current daily rate continues. Returns nulls when the dates do not allow a projection.
 */
export function campaignPacing(opts: { start: string | null; end: string | null; today: string; spent: string; budget: string | null }) {
  const { start, end, today } = opts;
  if (!start || !end || end < start) return null;
  const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86_400_000;
  const total = day(end) - day(start) + 1;
  const elapsed = Math.min(Math.max(day(today) - day(start) + 1, 0), total);
  const spent = new Decimal(opts.spent || 0);
  const projected = elapsed > 0 ? spent.div(elapsed).times(total) : null;
  const budget = opts.budget && !new Decimal(opts.budget).isZero() ? new Decimal(opts.budget) : null;
  return {
    elapsedPct: new Decimal(elapsed).div(total).times(100).toFixed(1),
    spentPct: budget ? spent.div(budget).times(100).toFixed(1) : null,
    projected: projected ? projected.toFixed(2) : null,
    projectedPct: projected && budget ? projected.div(budget).times(100).toFixed(1) : null,
    finished: day(today) > day(end),
    notStarted: day(today) < day(start),
  };
}
