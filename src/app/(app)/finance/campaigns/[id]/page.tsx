import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BarChart3 } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ProjectStatusBadge } from "@/components/shared/status";
import { DateRangeFilter } from "@/features/dashboard/date-range-filter";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate } from "@/lib/tz";
import type { SearchParams } from "@/lib/list-params";
import { campaignMetrics, fmtCount, fmtMultiple, fmtPct, type CampaignRollupRow } from "@/lib/finance/calc";
import {
  entryOptions, getBudget, getCampaign, getCampaignRollup, getExpenseBreakdown, getFinanceOptions, getMonthlyTrend, listPerformance,
  parseFinanceFilters,
} from "@/features/finance/queries";
import { BreakdownChart, ExpectedActualChart, TrendChart } from "@/features/finance/charts";
import { Kpi, Pairs, SectionHeading, UtilizationBar, VarianceTable, rangePhrase } from "@/features/finance/dashboard-parts";
import { PerformanceBadge, SourceNote } from "@/features/finance/badges";
import { AddPerformanceButton, BudgetButton, PerformanceRowActions } from "@/features/finance/plan-forms";
import { RecordExpenseButton, RecordRevenueButton } from "@/features/finance/entry-forms";
import { AskAiLink } from "@/features/ai/ask-ai-link";
import { CATEGORY_LABEL, PLATFORM_LABEL } from "@/features/finance/schema";

export const metadata: Metadata = { title: "Campaign Financials" };

const EMPTY_ROW = (id: string): CampaignRollupRow => ({
  campaign_id: id, campaign_name: "", client_id: "", client_name: "", status: "", start_date: null, end_date: null,
  gross_revenue: "0", refunds: "0", net_revenue: "0", attributed_revenue: "0", verified_revenue: "0", unverified_count: 0, orders: 0,
  new_customers: 0, ad_spend: "0", production: "0", influencer: "0", agency_fees: "0", other_costs: "0", has_budget: false,
  approved_budget: "0", expected_revenue: "0", expected_ad_spend: "0", expected_production: "0", expected_influencer: "0",
  expected_agency_fees: "0", expected_other: "0", budget_currency: null, impressions: 0, clicks: 0, conversions: "0", leads: 0, reported_spend: "0",
});

export default async function CampaignFinancePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const campaign = await getCampaign(ctx, id);
  if (!campaign) notFound();

  const sp = await searchParams;
  const f = { ...parseFinanceFilters(sp, ctx), client: undefined, campaign: id, platform: undefined, currency: undefined };
  const base = ctx.organization.base_currency;
  const canWrite = ctx.permissions.has("finance.write");
  const [options, lifetime, period, budget, trend, breakdown, performance] = await Promise.all([
    getFinanceOptions(ctx),
    getCampaignRollup(ctx, f, { dates: false }),
    getCampaignRollup(ctx, f),
    getBudget(ctx, id),
    getMonthlyTrend(ctx, f),
    getExpenseBreakdown(ctx, f, { dates: false }),
    listPerformance(ctx, id, f),
  ]);
  const life = lifetime[0] ?? EMPTY_ROW(id);
  const m = campaignMetrics(life);
  const p = campaignMetrics(period[0] ?? EMPTY_ROW(id));
  const entry = entryOptions(ctx, options);
  const defaults = { clientId: campaign.client?.id, campaignId: id };
  const remaining = m.approvedBudget.minus(m.totalInvestment);
  const perfProps = { campaignId: id, currencies: options.currencies, defaultCurrency: campaign.currency, today: entry.today };
  const plan = (actual: typeof m.netRevenue, expected: typeof m.netRevenue) =>
    m.hasBudget ? { value: formatMoney(expected, base), actual, expected } : null;

  const byCategory = new Map<string, ReturnType<typeof toDecimal>>();
  for (const b of breakdown) byCategory.set(b.category, (byCategory.get(b.category) ?? toDecimal(0)).plus(b.amount));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5">
        <Link href="/finance/campaigns" className="inline-flex w-fit items-center gap-1 text-xs text-muted hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden /> Campaign Financials
        </Link>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight md:text-[22px]">{campaign.name}</h1>
              <PerformanceBadge status={m.status} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              {campaign.client && <Link href={`/finance/clients/${campaign.client.id}`} className="hover:text-gold">{campaign.client.name}</Link>}
              <span aria-hidden>·</span><ProjectStatusBadge status={campaign.status} />
              {(campaign.start_date || campaign.end_date) && (
                <><span aria-hidden>·</span><span className="tabular">{campaign.start_date ? formatDate(campaign.start_date) : "—"} – {campaign.end_date ? formatDate(campaign.end_date) : "ongoing"}</span></>
              )}
              <span aria-hidden>·</span><Link href={`/projects/${id}`} className="hover:text-gold">Campaign workspace</Link>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AskAiLink ctx={ctx} question={`Analyze the profitability of the campaign "${campaign.name}": profit, ROI, ROAS, budget pacing, and what to change.`} />
            {canWrite && (
              <>
                <BudgetButton campaignId={id} budget={budget} currencies={options.currencies} defaultCurrency={campaign.currency} />
                <RecordExpenseButton options={entry} defaults={defaults} variant="secondary" />
                <RecordRevenueButton options={entry} defaults={defaults} />
              </>
            )}
          </div>
        </div>
      </div>

      <section className="flex flex-col gap-3" aria-label="Whole campaign">
        <SectionHeading title="Whole campaign" description={`Every non-voided entry for this campaign, in ${base}.${m.hasBudget ? "" : " No plan set yet, so there is nothing to compare against."}`} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          <Kpi label="Net revenue" value={formatMoney(m.netRevenue, base)} plan={plan(m.netRevenue, m.expected.revenue)}
            sub={m.refunds.isZero() ? undefined : `After ${formatMoney(m.refunds, base)} refunds`} />
          <Kpi label="Total investment" value={formatMoney(m.totalInvestment, base)} higherIsBetter={false} plan={plan(m.totalInvestment, m.expected.totalInvestment)} />
          <Kpi label="Profit" value={formatMoney(m.profit, base)} tone={m.profit.isNegative() ? "danger" : "default"} plan={plan(m.profit, m.expected.profit)} />
          <Kpi label="ROI" value={fmtPct(m.roi)} plan={m.hasBudget ? { value: fmtPct(m.expected.roi) } : null} />
          <Kpi label="ROAS" value={fmtMultiple(m.roas)} plan={m.hasBudget ? { value: fmtMultiple(m.expected.roas) } : null}
            sub={m.hasBudget ? undefined : "Attributed revenue ÷ ad spend"} />
          <Kpi label="Profit margin" value={fmtPct(m.profitMargin)} plan={m.hasBudget ? { value: fmtPct(m.expected.profitMargin) } : null} />
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <Card className="overflow-hidden lg:col-span-2">
            <CardHeader>
              <div>
                <CardTitle>Expected vs actual</CardTitle>
                <CardDescription>Variance = actual − expected; variance % is measured against the expected figure.</CardDescription>
              </div>
            </CardHeader>
            <VarianceTable m={m} base={base} />
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Budget</CardTitle>
                <CardDescription>
                  {budget ? `Plan set in ${budget.currency}${budget.currency !== base ? ` at ${budget.exchange_rate} ${base}` : ""}.` : "No approved budget yet."}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {m.hasBudget && !m.approvedBudget.isZero() ? (
                <>
                  <UtilizationBar value={m.budgetUtilization} />
                  <Pairs rows={[
                    ["Approved budget", formatMoney(m.approvedBudget, base)],
                    ["Invested so far", formatMoney(m.totalInvestment, base)],
                    [remaining.isNegative() ? "Over budget by" : "Remaining", <span key="r" className={remaining.isNegative() ? "text-danger" : undefined}>{formatMoney(remaining.abs(), base)}</span>],
                  ]} />
                </>
              ) : (
                <p className="text-[13px] text-muted">{canWrite ? "Set a plan to track spending against an approved budget." : "A finance manager can set the plan."}</p>
              )}
              {budget?.notes && <p className="border-t border-border pt-3 text-xs text-muted">{budget.notes}</p>}
              <Pairs rows={[
                ["Orders", fmtCount(life.orders)],
                ["Average order value", m.aov === null ? "N/A" : formatMoney(m.aov, base)],
                ["New customers", fmtCount(life.new_customers)],
                ["Cost per new customer", m.cac === null ? "N/A" : formatMoney(m.cac, base)],
                ["Verified revenue", formatMoney(m.verifiedRevenue, base)],
              ]} />
              {life.unverified_count > 0 && (
                <Link href={`/finance/ledger?campaign=${id}&verification=unverified`} className="text-xs text-warning hover:underline">
                  {life.unverified_count} unverified revenue {life.unverified_count === 1 ? "entry" : "entries"} →
                </Link>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Plan vs actual by line</CardTitle></CardHeader>
            <CardContent>
              <ExpectedActualChart currency={base} rows={[
                { label: "Revenue", expected: m.expected.revenue.toFixed(2), actual: m.netRevenue.toFixed(2) },
                { label: "Ad spend", expected: m.expected.adSpend.toFixed(2), actual: m.costs.adSpend.toFixed(2) },
                { label: "Production", expected: m.expected.production.toFixed(2), actual: m.costs.production.toFixed(2) },
                { label: "Influencers", expected: m.expected.influencer.toFixed(2), actual: m.costs.influencer.toFixed(2) },
                { label: "Agency fees", expected: m.expected.agencyFees.toFixed(2), actual: m.costs.agencyFees.toFixed(2) },
                { label: "Other", expected: m.expected.other.toFixed(2), actual: m.costs.other.toFixed(2) },
              ]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Costs by category</CardTitle>
                <CardDescription>Includes costs paid by the client and by MUSE.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <BreakdownChart currency={base} emptyTitle="No costs recorded" emptyHint="Record expenses against this campaign."
                rows={[...byCategory].map(([k, v]) => ({ label: CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] ?? k, value: v.toFixed(2) }))} />
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-label="Selected period">
        <SectionHeading
          title="By period"
          description={`Monthly trend and platform-reported delivery ${rangePhrase(f.range)}.`}
          actions={<DateRangeFilter range={f.range} />}
        />
        <Card>
          <CardHeader><CardTitle>Revenue vs costs by month</CardTitle></CardHeader>
          <CardContent>
            <TrendChart data={trend} currency={base} emptyTitle="Nothing recorded in this period" emptyHint="Try a longer date range."
              series={[{ key: "net_revenue", label: "Net revenue", color: "var(--chart-1)" }, { key: "total_costs", label: "Campaign costs", color: "var(--chart-2)" }]} />
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader>
            <div>
              <CardTitle>Platform-reported delivery</CardTitle>
              <CardDescription>
                As reported by the advertising platforms, entered by hand. Cost metrics use reported spend; they are not verified and
                reported conversion values are never counted as sales.
              </CardDescription>
            </div>
            {canWrite && <AddPerformanceButton {...perfProps} />}
          </CardHeader>
          <CardContent className="pb-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-border bg-surface-2/40 p-4 sm:grid-cols-3 lg:grid-cols-5">
              {([
                ["Impressions", fmtCount(p.delivery.impressions)],
                ["Clicks", fmtCount(p.delivery.clicks)],
                ["CTR", fmtPct(p.delivery.ctr, 2)],
                ["Conversions", fmtCount(p.delivery.conversions)],
                ["Conversion rate", fmtPct(p.delivery.conversionRate, 2)],
                ["Reported spend", formatMoney(p.delivery.reportedSpend, base)],
                ["CPM", p.delivery.cpm === null ? "N/A" : formatMoney(p.delivery.cpm, base)],
                ["CPC", p.delivery.cpc === null ? "N/A" : formatMoney(p.delivery.cpc, base)],
                ["CPA", p.delivery.cpa === null ? "N/A" : formatMoney(p.delivery.cpa, base)],
                ["CPL", p.delivery.cpl === null ? "N/A" : formatMoney(p.delivery.cpl, base)],
              ] as const).map(([k, v]) => (
                <div key={k}>
                  <p className="text-[11px] text-muted">{k}</p>
                  <p className="tabular text-sm font-medium">{v}</p>
                </div>
              ))}
            </div>
          </CardContent>
          {performance.length === 0 ? (
            <EmptyState compact icon={BarChart3} title="No platform figures in this period"
              description="Add daily figures from Meta, Google, TikTok or other platforms. Automatic imports arrive with advertising integrations." />
          ) : (
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH className="pl-5">Date</TH>
                  <TH>Platform</TH>
                  <TH className="text-right">Impressions</TH>
                  <TH className="text-right">Clicks</TH>
                  <TH className="hidden text-right md:table-cell">Conversions</TH>
                  <TH className="hidden text-right md:table-cell">Leads</TH>
                  <TH className="text-right">Reported spend</TH>
                  <TH className="hidden text-right lg:table-cell">Reported ROAS</TH>
                  {canWrite && <TH className="w-20 pr-5"><span className="sr-only">Actions</span></TH>}
                </TR>
              </THead>
              <TBody>
                {performance.map((r) => (
                  <TR key={r.id}>
                    <TD className="tabular pl-5 text-[13px]">{formatDate(r.performance_date)}</TD>
                    <TD className="text-[13px]">
                      {PLATFORM_LABEL[r.platform as keyof typeof PLATFORM_LABEL] ?? r.platform}
                      <span className="ml-1.5 text-[11px] text-subtle">{r.source === "manual" ? "manual" : r.source}</span>
                    </TD>
                    <TD className="tabular text-right text-[13px]">{fmtCount(r.impressions)}</TD>
                    <TD className="tabular text-right text-[13px]">{fmtCount(r.clicks)}</TD>
                    <TD className="tabular hidden text-right text-[13px] md:table-cell">{r.conversions === null ? <span className="text-subtle" title="Not reported by the platform">—</span> : fmtCount(r.conversions)}</TD>
                    <TD className="tabular hidden text-right text-[13px] md:table-cell">{fmtCount(r.leads)}</TD>
                    <TD className="tabular text-right text-[13px]">{formatMoney(r.reported_spend, r.currency)}</TD>
                    <TD className="tabular hidden text-right text-[13px] text-muted lg:table-cell">{r.reported_roas ? `${toDecimal(r.reported_roas).toFixed(2)}×` : "—"}</TD>
                    {canWrite && <TD className="pr-5"><PerformanceRowActions {...perfProps} row={r} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SourceNote>Amounts are converted to {base} at the rate frozen on each entry. N/A means the figure needs a non-zero denominator.</SourceNote>
        <Button asChild size="sm" variant="ghost"><Link href={`/finance/ledger?campaign=${id}&range=12m`}>Ledger entries <ArrowRight /></Link></Button>
      </div>
    </div>
  );
}
