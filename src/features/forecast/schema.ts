import { z } from "zod";
import type { ForecastMetric } from "@/lib/finance/forecast";

export const HISTORY_OPTIONS = ["6", "12", "24"] as const;
export const HORIZON_OPTIONS = ["3", "6", "12"] as const;
export const METRIC_LABEL: Record<ForecastMetric, string> = {
  net_revenue: "Client sales (net)", ad_spend: "Ad spend", total_costs: "Total costs", agency_invoiced: "MUSE invoiced", collected: "Collected",
};

export const forecastParamsSchema = z.object({
  client: z.uuid().optional(),
  method: z.enum(["linear_trend", "average"]).default("linear_trend"),
  history: z.enum(HISTORY_OPTIONS).default("12"),
  horizon: z.enum(HORIZON_OPTIONS).default("6"),
  growth: z.string().trim().regex(/^-?\d{1,3}(\.\d{1,2})?$/, "Enter a percentage like 5 or -10").default("0")
    .refine((v) => Number(v) >= -100 && Number(v) <= 500, "Between -100% and 500%"),
});
export type ForecastParams = z.output<typeof forecastParamsSchema>;

export const saveForecastSchema = z.object({
  name: z.string().trim().min(1, "Give the forecast a name").max(120),
  notes: z.string().trim().max(2000).optional().transform((v) => v || undefined),
});
export type SaveForecastInput = z.input<typeof saveForecastSchema>;

/** Reads URL params leniently: anything invalid falls back to the default. */
export function parseForecastParams(sp: Record<string, string | string[] | undefined>): ForecastParams {
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v || undefined; };
  const out: Record<string, unknown> = {};
  for (const k of ["client", "method", "history", "horizon", "growth"]) {
    const v = one(k);
    if (v === undefined) continue;
    const single = forecastParamsSchema.shape[k as keyof typeof forecastParamsSchema.shape].safeParse(v);
    if (single.success) out[k] = single.data;
  }
  return forecastParamsSchema.parse(out);
}
