import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, LineChart as LineIcon, Save } from "lucide-react";
import Decimal from "decimal.js";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar, FilterSelect } from "@/components/shared/list-controls";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { formatInTz } from "@/lib/tz";
import { FORECAST_METRICS, type ForecastMetric } from "@/lib/finance/forecast";
import type { SearchParams } from "@/lib/list-params";
import { getFinanceOptions } from "@/features/finance/queries";
import { computeForecast, getCampaignPacing, getSavedForecasts, getScheduledCollections } from "@/features/forecast/queries";
import { HISTORY_OPTIONS, HORIZON_OPTIONS, METRIC_LABEL, parseForecastParams } from "@/features/forecast/schema";
import { ForecastChart, SaveForecastButton, type ChartPoint } from "@/features/forecast/forecast-client";

export const metadata: Metadata = { title: "Forecasting" };

const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export default async function ForecastingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const params = parseForecastParams(sp);
  const metricParam = Array.isArray(sp.metric) ? sp.metric[0] : sp.metric;
  const metric: ForecastMetric = (FORECAST_METRICS as readonly string[]).includes(metricParam ?? "") ? (metricParam as ForecastMetric) : "net_revenue";
  const base = ctx.organization.base_currency;
  const tz = ctx.organization.timezone;
  const [options, forecast, collections, pacing, saved] = await Promise.all([
    getFinanceOptions(ctx), computeForecast(ctx, params), getScheduledCollections(ctx, params.client), getCampaignPacing(ctx, params.client), getSavedForecasts(ctx),
  ]);
  const s = forecast.series[metric];
  const chart: ChartPoint[] = [
    ...forecast.history.map((h, i) => ({
      period: h.period, actual: h.values[metric],
      // The last actual month also starts the dashed line so the two connect.
      expected: i === forecast.history.length - 1 && s.enough ? h.values[metric] : null, lower: null, upper: null,
    })),
    ...(s.enough ? s.points.map((p) => ({ period: p.period, actual: null, expected: p.expected, lower: p.lower, upper: p.upper })) : []),
  ];
  const clientName = params.client ? options.clients.find((c) => c.id === params.client)?.name : undefined;
  const canSave = ctx.permissions.has("finance.write");
  const money = (v: string | Decimal) => formatMoney(v.toString(), base);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Financial Intelligence" title="Forecasting"
        description="Projections from your own recorded history, in the base currency. They are estimates from past months, not commitments: check them against the client's plans."
        actions={canSave ? <SaveForecastButton params={params} defaultName={`${clientName ?? "All clients"} · ${monthLabel(forecast.firstPeriod)} +${params.horizon} months`} /> : undefined} />

      <FilterBar>
        <FilterSelect label="Client" param="client" allLabel="All clients" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
        <FilterSelect label="Measure" param="metric" allLabel={METRIC_LABEL.net_revenue} className="sm:w-48"
          options={FORECAST_METRICS.filter((m) => m !== "net_revenue").map((m) => ({ value: m, label: METRIC_LABEL[m] }))} />
        <FilterSelect label="Method" param="method" allLabel="Linear trend" options={[{ value: "average", label: "Monthly average" }]} />
        <FilterSelect label="History" param="history" allLabel="Last 12 months" options={HISTORY_OPTIONS.filter((h) => h !== "12").map((h) => ({ value: h, label: `Last ${h} months` }))} />
        <FilterSelect label="Horizon" param="horizon" allLabel="Next 6 months" options={HORIZON_OPTIONS.filter((h) => h !== "6").map((h) => ({ value: h, label: `Next ${h} months` }))} />
        <FilterSelect label="Adjustment" param="growth" allLabel="No adjustment" className="sm:w-40"
          options={["-20", "-10", "-5", "5", "10", "20", "50"].map((g) => ({ value: g, label: `${Number(g) > 0 ? "+" : ""}${g}% adjustment` }))} />
      </FilterBar>

      <Card>
        <CardHeader className="flex-col gap-1">
          <CardTitle>{METRIC_LABEL[metric]}{clientName ? ` · ${clientName}` : ""}</CardTitle>
          <CardDescription>
            {params.method === "linear_trend" ? "Straight-line trend" : "Monthly average"} over {forecast.history.length} full months ({monthLabel(forecast.history[0].period)} – {monthLabel(forecast.history[forecast.history.length - 1].period)})
            {params.growth !== "0" ? `, adjusted by ${params.growth}%` : ""}.
            {s.enough && s.trendPerMonth !== null ? ` Trend: ${new Decimal(s.trendPerMonth).isNeg() ? "" : "+"}${money(s.trendPerMonth)} per month.` : ""}
            {" "}The range is a rough band from how much past months varied.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {s.enough ? <ForecastChart data={chart} currency={base} label={METRIC_LABEL[metric]} />
            : <EmptyState compact icon={LineIcon} title="Not enough history to forecast" description="A forecast needs at least 3 months with activity in the chosen history window. Try a longer history or another measure." />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-col gap-1">
          <CardTitle>Forecast by month</CardTitle>
          <CardDescription>Expected values; N/A where a measure has too little history.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Month</TH>{FORECAST_METRICS.map((m) => <TH key={m} className="text-right">{METRIC_LABEL[m]}</TH>)}</TR></THead>
            <TBody>
              {Array.from({ length: Number(params.horizon) }, (_, i) => i).map((i) => {
                const period = forecast.series.net_revenue.points[i]?.period ?? FORECAST_METRICS.map((m) => forecast.series[m].points[i]?.period).find(Boolean);
                return (
                  <TR key={i}>
                    <TD>{period ? monthLabel(period) : `Month ${i + 1}`}</TD>
                    {FORECAST_METRICS.map((m) => {
                      const p = forecast.series[m].points[i];
                      return <TD key={m} className="tabular text-right">{p ? money(p.expected) : <span className="text-subtle">N/A</span>}</TD>;
                    })}
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-col gap-1">
            <CardTitle>Scheduled collections</CardTitle>
            <CardDescription>Unpaid balances on issued invoices, by due month. These are amounts owed, not predictions.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {collections.length === 0 ? <EmptyState compact icon={CalendarClock} title="Nothing outstanding" description="No issued invoices have a balance due." /> : (
              <Table>
                <THead><TR><TH>Due</TH><TH className="text-right">Invoices</TH><TH className="text-right">Amount</TH></TR></THead>
                <TBody>
                  {collections.map((c) => (
                    <TR key={c.bucket}>
                      <TD>{c.bucket === "overdue" ? <Link href="/finance/invoices?status=overdue" className="text-danger hover:underline">Overdue</Link> : monthLabel(c.bucket)}</TD>
                      <TD className="tabular text-right">{c.invoices}</TD>
                      <TD className="tabular text-right">{money(c.amount)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-col gap-1">
            <CardTitle>Campaign pacing</CardTitle>
            <CardDescription>Projected total costs at the end date if spending continues at the current daily rate.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {pacing.length === 0 ? <EmptyState compact icon={CalendarClock} title="No running campaigns with dates" description="Campaigns need a start and end date to be paced." /> : (
              <Table>
                <THead><TR><TH>Campaign</TH><TH className="text-right">Time used</TH><TH className="text-right">Spent</TH><TH className="text-right">Projected</TH></TR></THead>
                <TBody>
                  {pacing.map((p) => (
                    <TR key={p.id}>
                      <TD><Link href={`/finance/campaigns/${p.id}`} className="font-medium hover:text-gold">{p.name}</Link><div className="text-[12px] text-subtle">{p.client}</div></TD>
                      <TD className="tabular text-right">{p.pacing.notStarted ? "Not started" : `${p.pacing.elapsedPct}%`}</TD>
                      <TD className="tabular text-right">{money(p.spent)}{p.pacing.spentPct && <div className="text-[12px] text-subtle">{p.pacing.spentPct}% of budget</div>}</TD>
                      <TD className="tabular text-right">
                        {p.pacing.projected ? money(p.pacing.projected) : <span className="text-subtle">N/A</span>}
                        {p.pacing.projectedPct && <div className={Number(p.pacing.projectedPct) > 100 ? "text-[12px] text-danger" : "text-[12px] text-subtle"}>{p.pacing.projectedPct}% of budget</div>}
                        {!p.budget && <div className="text-[12px] text-subtle">No budget set</div>}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="saved" className="flex flex-col gap-3">
        <h2 id="saved" className="text-sm font-semibold">Saved forecasts</h2>
        {saved.length === 0 ? <EmptyState compact icon={Save} title="No saved forecasts" description="Save a snapshot to compare it later with actual results." /> : (
          <div className="flex flex-col gap-2">
            {saved.map((f) => {
              const done = f.comparison.filter((c) => c.actual !== null);
              const errors = done.filter((c) => !new Decimal(c.actual!).isZero()).map((c) => new Decimal(c.expected).minus(c.actual!).abs().div(c.actual!));
              const mape = errors.length ? Decimal.sum(...errors).div(errors.length).times(100).toFixed(1) : null;
              return (
                <details key={f.id} className="rounded-lg border border-border bg-surface">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13px]">
                    <span className="font-medium">{f.name}</span>
                    <Badge tone="neutral">{f.method === "linear_trend" ? "Linear trend" : "Average"}</Badge>
                    <span className="text-muted">{f.client_name ?? "All clients"} · {f.horizon_months} months from {monthLabel(f.first_period.slice(0, 7))}</span>
                    <span className="text-subtle">{mape ? `Sales off by ${mape}% on average so far` : done.length ? "Actuals recorded" : "No finished months yet"}</span>
                    <span className="ml-auto text-subtle tabular">{formatInTz(f.created_at, tz, "date")}{f.created_by_name ? ` · ${f.created_by_name}` : ""}</span>
                  </summary>
                  <div className="border-t border-border px-4 py-3">
                    {f.notes && <p className="mb-2 text-[13px] text-muted">{f.notes}</p>}
                    <table className="w-full text-[13px]">
                      <thead><tr className="text-left text-[11px] tracking-wide text-muted uppercase">
                        <th className="py-1 font-medium">Month</th><th className="py-1 text-right font-medium">Forecast sales</th>
                        <th className="py-1 text-right font-medium">Range</th><th className="py-1 text-right font-medium">Actual sales</th>
                      </tr></thead>
                      <tbody>
                        {f.comparison.map((c) => (
                          <tr key={c.period} className="border-t border-border">
                            <td className="py-1">{monthLabel(c.period)}</td>
                            <td className="tabular py-1 text-right">{money(c.expected)}</td>
                            <td className="tabular py-1 text-right text-muted">{c.lower && c.upper ? `${money(c.lower)} – ${money(c.upper)}` : "—"}</td>
                            <td className="tabular py-1 text-right">{c.actual === null ? <span className="text-subtle">Not finished</span> : money(c.actual)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
