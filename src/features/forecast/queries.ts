import "server-only";
import Decimal from "decimal.js";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { isoDateInTz } from "@/lib/tz";
import { FORECAST_METRICS, addMonths, campaignPacing, forecastSeries, historyWindow, type ForecastMetric, type SeriesForecast } from "@/lib/finance/forecast";
import type { CampaignRollupRow } from "@/lib/finance/calc";
import type { ForecastParams } from "./schema";

export type ForecastResult = {
  params: ForecastParams;
  history: { period: string; values: Record<ForecastMetric, string> }[];
  firstPeriod: string;
  series: Record<ForecastMetric, SeriesForecast>;
};

export async function computeForecast(ctx: SessionContext, params: ForecastParams): Promise<ForecastResult> {
  const supabase = await createClient();
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const win = historyWindow(today, Number(params.history));
  const { data, error } = await supabase.rpc("finance_monthly_trend", {
    p_org: ctx.organization.id, p_from: win.from, p_to: win.to, p_client: params.client ?? null, p_campaign: null, p_platform: null, p_currency: null,
  });
  if (error) throw new Error(`Could not load history: ${error.message}`);
  const byPeriod = new Map(((data ?? []) as ({ period: string } & Record<ForecastMetric, string>)[]).map((r) => [r.period, r]));
  const history = win.periods.map((p) => ({
    period: p,
    values: Object.fromEntries(FORECAST_METRICS.map((m) => [m, byPeriod.get(p)?.[m] ?? "0"])) as Record<ForecastMetric, string>,
  }));
  const firstPeriod = today.slice(0, 7);
  const series = Object.fromEntries(FORECAST_METRICS.map((m) => [m, forecastSeries(history.map((h) => h.values[m]), {
    method: params.method, horizon: Number(params.horizon), growthPct: params.growth, startPeriod: firstPeriod,
  })])) as Record<ForecastMetric, SeriesForecast>;
  return { params, history, firstPeriod, series };
}

export type Collection = { bucket: string; label: string; amount: Decimal; invoices: number };
/** Money still owed on issued invoices, grouped by the month it is due (overdue first). In base currency. */
export async function getScheduledCollections(ctx: SessionContext, clientId?: string): Promise<Collection[]> {
  const supabase = await createClient();
  let q = supabase.from("invoices").select("due_date, balance_due, exchange_rate, status")
    .eq("organization_id", ctx.organization.id).in("status", ["sent", "partially_paid", "overdue"]);
  if (clientId) q = q.eq("client_id", clientId);
  const { data, error } = await q;
  if (error) throw new Error(`Could not load invoices: ${error.message}`);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const buckets = new Map<string, Collection>();
  for (const inv of data ?? []) {
    const due = new Decimal(inv.balance_due).times(inv.exchange_rate).toDecimalPlaces(2);
    if (due.lte(0)) continue;
    const key = inv.due_date < today ? "overdue" : inv.due_date.slice(0, 7);
    const b = buckets.get(key) ?? { bucket: key, label: key, amount: new Decimal(0), invoices: 0 };
    b.amount = b.amount.plus(due);
    b.invoices++;
    buckets.set(key, b);
  }
  return [...buckets.values()].sort((a, b) => (a.bucket === "overdue" ? -1 : b.bucket === "overdue" ? 1 : a.bucket.localeCompare(b.bucket)));
}

export type PacingRow = { id: string; name: string; client: string; currency: string; spent: string; budget: string | null; pacing: NonNullable<ReturnType<typeof campaignPacing>> };
/** Active campaigns with dates: spend so far and projected total spend at the current rate (budget currency where set). */
export async function getCampaignPacing(ctx: SessionContext, clientId?: string): Promise<PacingRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_campaign_rollup", {
    p_org: ctx.organization.id, p_from: null, p_to: null, p_client: clientId ?? null, p_campaign: null, p_platform: null, p_currency: null,
  });
  if (error) throw new Error(`Could not load campaigns: ${error.message}`);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  return ((data ?? []) as CampaignRollupRow[])
    .filter((c) => ["active", "planning", "on_hold"].includes(c.status))
    .map((c) => {
      const spent = new Decimal(c.ad_spend).plus(c.production).plus(c.influencer).plus(c.agency_fees).plus(c.other_costs).toFixed(2);
      const pacing = campaignPacing({ start: c.start_date, end: c.end_date, today, spent, budget: c.has_budget ? c.approved_budget : null });
      return pacing && !pacing.finished ? { id: c.campaign_id, name: c.campaign_name, client: c.client_name, currency: ctx.organization.base_currency, spent, budget: c.has_budget ? c.approved_budget : null, pacing } : null;
    })
    .filter((x): x is PacingRow => x !== null);
}

export type SavedForecast = {
  id: string; name: string; method: string; history_months: number; horizon_months: number; growth_adjustment_pct: string; first_period: string;
  notes: string | null; created_at: string; client_name: string | null; created_by_name: string | null;
  comparison: { period: string; expected: string; lower: string | null; upper: string | null; actual: string | null }[];
};

/** Saved snapshots with forecast-vs-actual for the months that have finished. */
export async function getSavedForecasts(ctx: SessionContext): Promise<SavedForecast[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("financial_forecasts")
    .select("id, name, method, history_months, horizon_months, growth_adjustment_pct, first_period, notes, created_at, client_id, client:clients(name), by:profiles!financial_forecasts_created_by_fkey(full_name), lines:financial_forecast_lines(period, metric, expected, lower_bound, upper_bound)")
    .eq("organization_id", ctx.organization.id).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(`Could not load saved forecasts: ${error.message}`);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const current = today.slice(0, 7);
  const out: SavedForecast[] = [];
  for (const f of data ?? []) {
    const lines = ((f.lines ?? []) as { period: string; metric: string; expected: string; lower_bound: string | null; upper_bound: string | null }[])
      .filter((l) => l.metric === "net_revenue").sort((a, b) => a.period.localeCompare(b.period));
    const done = lines.filter((l) => l.period.slice(0, 7) < current);
    let actual = new Map<string, string>();
    if (done.length) {
      const last = done[done.length - 1].period.slice(0, 7);
      const [y, m] = last.split("-").map(Number);
      const { data: trend } = await supabase.rpc("finance_monthly_trend", {
        p_org: ctx.organization.id, p_from: done[0].period, p_to: `${last}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`,
        p_client: f.client_id ?? null, p_campaign: null, p_platform: null, p_currency: null,
      });
      actual = new Map(((trend ?? []) as { period: string; net_revenue: string }[]).map((t) => [t.period, t.net_revenue]));
    }
    out.push({
      id: f.id, name: f.name, method: f.method, history_months: f.history_months, horizon_months: f.horizon_months,
      growth_adjustment_pct: f.growth_adjustment_pct, first_period: f.first_period, notes: f.notes, created_at: f.created_at,
      client_name: (f.client as unknown as { name: string } | null)?.name ?? null,
      created_by_name: (f.by as unknown as { full_name: string } | null)?.full_name ?? null,
      comparison: lines.map((l) => ({ period: l.period.slice(0, 7), expected: l.expected, lower: l.lower_bound, upper: l.upper_bound, actual: l.period.slice(0, 7) < current ? actual.get(l.period.slice(0, 7)) ?? "0" : null })),
    });
  }
  return out;
}

export { addMonths };
