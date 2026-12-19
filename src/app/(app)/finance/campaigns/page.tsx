import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { FilterSelect } from "@/components/shared/list-controls";
import { formatMoney } from "@/lib/money";
import { humanize } from "@/lib/utils";
import { campaignMetrics, fmtPct, sumCampaigns } from "@/lib/finance/calc";
import { pick, type SearchParams } from "@/lib/list-params";
import { getCampaignRollup, getFinanceOptions, parseFinanceFilters } from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { CampaignTable, Kpi, PlatformNotice } from "@/features/finance/dashboard-parts";
import { SourceNote } from "@/features/finance/badges";
import { PROJECT_STATUSES } from "@/features/projects/schema";

export const metadata: Metadata = { title: "Campaign Financials" };

export default async function FinanceCampaignsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const f = parseFinanceFilters(sp, ctx);
  const status = pick(sp, "status", PROJECT_STATUSES);
  const base = ctx.organization.base_currency;
  const [options, rollup] = await Promise.all([getFinanceOptions(ctx), getCampaignRollup(ctx, f, { dates: false })]);
  const filtered = status ? rollup.filter((r) => r.status === status) : rollup;
  const rows = filtered.map((row) => ({ row, m: campaignMetrics(row) }));
  const total = sumCampaigns(filtered);
  const over = rows.filter((r) => r.m.status === "over_budget").length;
  const loss = rows.filter((r) => r.m.status === "loss").length;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Campaign Financials"
        description={`Whole-campaign plan against actuals for every campaign, in ${base}. Open a campaign for its budget, variance and platform figures.`}
      />
      <FinanceFilterBar range={f.range} options={options} show={{ dates: false, client: true, platform: true, currency: true }}
        extra={<FilterSelect label="Campaign status" param="status" allLabel="Any status" className="sm:w-36"
          options={PROJECT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />} />
      <PlatformNotice platform={f.platform} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <Kpi label="Campaigns" value={String(rows.length)} sub={`${rows.filter((r) => r.m.hasBudget).length} with a plan`} />
        <Kpi label="Approved budgets" value={formatMoney(total.approvedBudget, base)} sub={`Used ${fmtPct(total.budgetUtilization, 0)}`} />
        <Kpi label="Investment" value={formatMoney(total.totalInvestment, base)} />
        <Kpi label="Net revenue" value={formatMoney(total.netRevenue, base)} />
        <Kpi label="Profit" value={formatMoney(total.profit, base)} tone={total.profit.isNegative() ? "danger" : "default"} sub={`ROI ${fmtPct(total.roi)}`} />
        <Kpi label="Need attention" value={String(over + loss)} tone={over + loss > 0 ? "danger" : "default"} sub={`${over} over budget · ${loss} loss-making`} />
      </div>
      <Card className="overflow-hidden">
        <CampaignTable rows={rows} base={base} emptyHint="No campaigns match these filters." />
      </Card>
      <SourceNote>
        Figures cover each campaign&apos;s whole life. Budget used = total investment ÷ approved budget. Plans set in another currency
        are converted at the rate frozen when the plan was saved.
      </SourceNote>
    </div>
  );
}
