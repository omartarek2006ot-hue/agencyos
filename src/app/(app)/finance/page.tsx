import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatMoney, toDecimal } from "@/lib/money";
import { agencyPosition, campaignMetrics, fmtMultiple, fmtPct, sumCampaigns } from "@/lib/finance/calc";
import type { SearchParams } from "@/lib/list-params";
import {
  getAgencySummary, getCampaignRollup, getExpenseBreakdown, getFinanceOptions, getMonthlyTrend, parseFinanceFilters,
} from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { BreakdownChart, ExpectedActualChart, TrendChart } from "@/features/finance/charts";
import { AlertList, CampaignTable, Kpi, PlatformNotice, SectionHeading, campaignAlerts, rangePhrase, type Alert } from "@/features/finance/dashboard-parts";
import { SourceNote } from "@/features/finance/badges";
import { countOpenAlerts } from "@/features/alerts/queries";
import { CATEGORY_LABEL } from "@/features/finance/schema";

export const metadata: Metadata = { title: "Financial Overview" };

export default async function FinancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const f = parseFinanceFilters(await searchParams, ctx);
  const base = ctx.organization.base_currency;
  const [options, rollup, lifetime, trend, summary, breakdown] = await Promise.all([
    getFinanceOptions(ctx),
    getCampaignRollup(ctx, f),
    getCampaignRollup(ctx, f, { dates: false }),
    getMonthlyTrend(ctx, f),
    getAgencySummary(ctx, f),
    getExpenseBreakdown(ctx, f),
  ]);
  const openAlerts = await countOpenAlerts(ctx);

  const rows = rollup.map((row) => ({ row, m: campaignMetrics(row) }));
  const total = sumCampaigns(rollup);
  const life = lifetime.map((row) => ({ row, m: campaignMetrics(row) }));
  const planned = life.filter((r) => r.m.hasBudget);
  const plan = sumCampaigns(planned.map((r) => r.row));
  const agency = agencyPosition(summary);
  const verifiedShare = total.netRevenue.isZero() ? null : total.verifiedRevenue.div(total.netRevenue).times(100);

  const alerts: Alert[] = [];
  if (summary.overdue_count > 0) {
    alerts.push({ tone: "danger", title: `${summary.overdue_count} overdue ${summary.overdue_count === 1 ? "invoice" : "invoices"}`, detail: `${formatMoney(summary.overdue, base)} past due from clients.`, href: "/finance/invoices?status=overdue" });
  }
  if (!toDecimal(summary.unpaid_expenses).isZero()) {
    alerts.push({ tone: "warning", title: "Unpaid expenses", detail: `${formatMoney(summary.unpaid_expenses, base)} recorded but not yet fully paid.`, href: "/finance/ledger?tab=expenses&payment=unpaid" });
  }
  alerts.push(...campaignAlerts(life.filter((r) => r.m.status !== "no_activity"), base));

  const byCategory = new Map<string, ReturnType<typeof toDecimal>>();
  for (const b of breakdown) byCategory.set(b.category, (byCategory.get(b.category) ?? toDecimal(0)).plus(b.amount));
  const active = rows.filter((r) => r.m.status !== "no_activity");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Financial Overview"
        description={`Campaign results for clients and MUSE's own agency finances, kept apart. All amounts in ${base}, converted at the rate frozen on each entry.`}
        actions={<Button asChild size="sm" variant="secondary"><Link href="/finance/reports">Reports <ArrowRight /></Link></Button>}
      />
      <FinanceFilterBar range={f.range} options={options} />
      <PlatformNotice platform={f.platform} />

      <section aria-labelledby="campaign-results" className="flex flex-col gap-3">
        <SectionHeading
          title="Campaign results"
          description={`Client sales and the costs invested to achieve them, ${rangePhrase(f.range)}. This is not MUSE income. Revenue is net of refunds and voids; ad spend is what was recorded as spent, not platform-reported.`}
        />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          <Kpi label="Net campaign revenue" value={formatMoney(total.netRevenue, base)}
            sub={verifiedShare === null ? "No revenue in range" : `${fmtPct(verifiedShare, 0)} verified`} />
          <Kpi label="Ad spend" value={formatMoney(total.costs.adSpend, base)} />
          <Kpi label="Campaign costs" value={formatMoney(total.totalInvestment, base)} sub="Ad spend, production, influencers, fees, other" />
          <Kpi label="Campaign profit" value={formatMoney(total.profit, base)} tone={total.profit.isNegative() ? "danger" : "default"} sub={`Margin ${fmtPct(total.profitMargin)}`} />
          <Kpi label="ROI" value={fmtPct(total.roi)} sub="Profit ÷ investment" />
          <Kpi label="ROAS" value={fmtMultiple(total.roas)} sub="Attributed revenue ÷ ad spend" />
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <div>
                <CardTitle>Revenue vs costs by month</CardTitle>
                <CardDescription>Net campaign revenue against total campaign costs.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <TrendChart data={trend} currency={base} emptyTitle="Nothing recorded in this period" emptyHint="Record revenue and expenses in the ledger to see the trend."
                series={[{ key: "net_revenue", label: "Net revenue", color: "var(--chart-1)" }, { key: "total_costs", label: "Campaign costs", color: "var(--chart-2)" }]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Alerts</CardTitle>
                <CardDescription>Overdue invoices, budget and profit warnings, unverified sales.</CardDescription>
              </div>
              <Link href="/finance/alerts" className="shrink-0 text-[13px] text-gold hover:underline">
                {openAlerts ? `${openAlerts} open · ` : ""}All alerts
              </Link>
            </CardHeader>
            <CardContent className="max-h-80 overflow-y-auto"><AlertList alerts={alerts} /></CardContent>
          </Card>
        </div>
      </section>

      <section aria-labelledby="agency" className="flex flex-col gap-3">
        <SectionHeading
          title="MUSE agency finances"
          description="What MUSE billed its clients and the costs MUSE itself carried. Invoices are filtered by issue date; payments by payment date."
          actions={<Button asChild size="sm" variant="ghost"><Link href="/finance/invoices">Invoices <ArrowRight /></Link></Button>}
        />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          <Kpi label="Agency revenue (invoiced)" value={formatMoney(agency.invoiced, base)} />
          <Kpi label="Collected" value={formatMoney(agency.collected, base)} sub={`Collection rate ${fmtPct(agency.collectionRate, 0)}`} />
          <Kpi label="Outstanding" value={formatMoney(agency.outstanding, base)} sub={`${summary.outstanding_count} open ${summary.outstanding_count === 1 ? "invoice" : "invoices"}`} />
          <Kpi label="Overdue" value={formatMoney(agency.overdue, base)} tone={agency.overdue.isZero() ? "default" : "danger"} sub={`${summary.overdue_count} past due`} />
          <Kpi label="Costs MUSE carried" value={formatMoney(agency.costs, base)} sub={`Internal ${formatMoney(summary.internal_expenses, base)}`} />
          <Kpi label="Agency profit" value={formatMoney(agency.profit, base)} tone={agency.profit.isNegative() ? "danger" : "default"} sub={`Margin ${fmtPct(agency.margin)}`} />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Invoiced vs collected</CardTitle>
                <CardDescription>Monthly agency billing against payments received.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <TrendChart data={trend} currency={base} emptyTitle="No invoices in this period" emptyHint="Issued invoices and recorded payments appear here."
                series={[{ key: "agency_invoiced", label: "Invoiced", color: "var(--chart-1)" }, { key: "collected", label: "Collected", color: "var(--chart-3)" }]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>All expenses by category</CardTitle>
                <CardDescription>Total {formatMoney(summary.all_expenses, base)}, whoever paid.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <BreakdownChart currency={base} emptyTitle="No expenses in this period" emptyHint="Record expenses in the ledger."
                rows={[...byCategory].map(([k, v]) => ({ label: CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] ?? k, value: v.toFixed(2) }))} />
            </CardContent>
          </Card>
        </div>
      </section>

      <section aria-labelledby="plan" className="flex flex-col gap-3">
        <SectionHeading
          title="Plan vs actual"
          description={`Whole-campaign plan against whole-campaign actuals for the ${planned.length} ${planned.length === 1 ? "campaign" : "campaigns"} with a plan. Not limited to the date range, because plans cover the full campaign.`}
        />
        <div className="grid gap-3 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardContent className="pt-5">
              <ExpectedActualChart currency={base} rows={[
                { label: "Net revenue", expected: plan.expected.revenue.toFixed(2), actual: plan.netRevenue.toFixed(2) },
                { label: "Ad spend", expected: plan.expected.adSpend.toFixed(2), actual: plan.costs.adSpend.toFixed(2) },
                { label: "Production", expected: plan.expected.production.toFixed(2), actual: plan.costs.production.toFixed(2) },
                { label: "Influencers", expected: plan.expected.influencer.toFixed(2), actual: plan.costs.influencer.toFixed(2) },
                { label: "Agency fees", expected: plan.expected.agencyFees.toFixed(2), actual: plan.costs.agencyFees.toFixed(2) },
                { label: "Profit", expected: plan.expected.profit.toFixed(2), actual: plan.profit.toFixed(2) },
              ]} />
            </CardContent>
          </Card>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            <Kpi label="Revenue" value={formatMoney(plan.netRevenue, base)} plan={{ value: formatMoney(plan.expected.revenue, base), actual: plan.netRevenue, expected: plan.expected.revenue }} />
            <Kpi label="Investment" value={formatMoney(plan.totalInvestment, base)} higherIsBetter={false}
              plan={{ value: formatMoney(plan.expected.totalInvestment, base), actual: plan.totalInvestment, expected: plan.expected.totalInvestment }} />
            <Kpi label="Profit" value={formatMoney(plan.profit, base)} tone={plan.profit.isNegative() ? "danger" : "default"}
              plan={{ value: formatMoney(plan.expected.profit, base), actual: plan.profit, expected: plan.expected.profit }} />
            <Kpi label="ROI" value={fmtPct(plan.roi)} plan={{ value: fmtPct(plan.expected.roi) }} />
          </div>
        </div>
      </section>

      <section aria-labelledby="comparison" className="flex flex-col gap-3">
        <SectionHeading title="Campaign comparison" description={`Campaigns with activity ${rangePhrase(f.range)}.`}
          actions={<Button asChild size="sm" variant="ghost"><Link href="/finance/campaigns">All campaigns <ArrowRight /></Link></Button>} />
        <Card className="overflow-hidden">
          <CampaignTable rows={active} base={base} emptyHint="No campaign revenue or costs recorded for these filters." />
        </Card>
        <SourceNote>
          Revenue counts only sales recorded in the ledger. Platform-reported conversion values (Meta, Google, …) are never added
          together or treated as sales. Ratios show N/A when their denominator is zero.
        </SourceNote>
      </section>
    </div>
  );
}
