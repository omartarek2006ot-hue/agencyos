"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { FORECAST_METRICS } from "@/lib/finance/forecast";
import { computeForecast } from "./queries";
import { forecastParamsSchema, saveForecastSchema, type SaveForecastInput } from "./schema";

/** Saves a snapshot. The numbers are recomputed here from the same settings; nothing calculated in the browser is stored. */
export async function saveForecast(params: unknown, input: SaveForecastInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const p = forecastParamsSchema.parse(params);
    const v = saveForecastSchema.parse(input);
    const f = await computeForecast(ctx, p);
    const lines = FORECAST_METRICS.flatMap((m) => f.series[m].enough
      ? f.series[m].points.map((pt) => ({ period: `${pt.period}-01`, metric: m, expected: pt.expected, lower_bound: pt.lower, upper_bound: pt.upper }))
      : []);
    if (!lines.length) return { ok: false, error: "There is not enough history to save a forecast (at least 3 months with activity)." };
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("save_forecast", {
      p_org: ctx.organization.id,
      p_header: {
        name: v.name, notes: v.notes ?? null, client_id: p.client ?? null, campaign_id: null, method: p.method,
        history_months: Number(p.history), horizon_months: Number(p.horizon), growth_adjustment_pct: p.growth,
        first_period: `${f.firstPeriod}-01`,
        assumptions: { history_from: f.history[0]?.period, history_to: f.history[f.history.length - 1]?.period, band: "±1.28 standard deviations of history", metrics_without_history: FORECAST_METRICS.filter((m) => !f.series[m].enough) },
      },
      p_lines: lines,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/finance/forecasting");
    return { ok: true, data: { id: data as string }, message: "Forecast saved" };
  });
}
