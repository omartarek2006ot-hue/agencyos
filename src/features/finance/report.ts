import "server-only";
import type Decimal from "decimal.js";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate, isoDateInTz } from "@/lib/tz";
import type { SessionContext } from "@/lib/auth/context";
import type { DateRange } from "@/lib/date-range";
import {
  agencyPosition, campaignMetrics, fmtCount, fmtMultiple, fmtPct, fmtSignedPct, sumCampaigns, variance, type CampaignMetrics, type Ratio,
} from "@/lib/finance/calc";
import type { XNumFormat } from "@/lib/xlsx/writer";
import {
  getAgencySummary, getCampaign, getCampaignRollup, getClientBasics, getExpenseBreakdown, getMonthlyTrend, listClientPayments,
  parseFinanceFilters, type FinanceFilters,
} from "./queries";
import { CATEGORY_LABEL, PAYMENT_METHOD_LABEL } from "./schema";

/**
 * One report model feeds the on-screen preview, the PDF and the Excel export,
 * so the three can never disagree. Each cell carries its display text and,
 * for numbers, the exact decimal value (null = N/A) for spreadsheets.
 */

export type Cell = { text: string; value?: string | null; fmt?: XNumFormat };
export type ReportColumn = { label: string; width: number; align?: "left" | "right"; xlsxWidth?: number };
export type ReportTable = { name: string; title: string; note?: string; columns: ReportColumn[]; rows: Cell[][]; total?: Cell[] };
export type ReportSection = { heading: string; note?: string; pairs?: [string, Cell][]; table?: ReportTable };
export type Report = {
  title: string;
  subtitle: string;
  fileStem: string;
  parameters: [string, string][];
  sections: ReportSection[];
};

export const REPORT_SCOPES = ["agency", "client", "campaign"] as const;
export type ReportScope = (typeof REPORT_SCOPES)[number];

const txt = (text: string): Cell => ({ text });
const money = (d: Decimal | string, cur: string): Cell => ({ text: formatMoney(d, cur), value: toDecimal(d).toFixed(2), fmt: "money" });
const moneyOrNa = (d: Ratio, cur: string): Cell => (d === null ? { text: "N/A", value: null } : money(d, cur));
const pct = (r: Ratio): Cell => ({ text: fmtPct(r), value: r === null ? null : r.toDecimalPlaces(4).toFixed(), fmt: "pct" });
const mult = (r: Ratio): Cell => ({ text: fmtMultiple(r), value: r === null ? null : r.toDecimalPlaces(4).toFixed(), fmt: "multiple" });
const count = (v: Decimal | number | string): Cell => {
  const d = toDecimal(v);
  return { text: fmtCount(d), value: d.toFixed(), fmt: d.isInteger() ? "int" : "decimal" };
};

function summaryPairs(m: CampaignMetrics, cur: string): [string, Cell][] {
  return [
    ["Gross revenue", money(m.grossRevenue, cur)],
    ["Refunds", money(m.refunds, cur)],
    ["Net revenue", money(m.netRevenue, cur)],
    ["Attributed revenue", money(m.attributedRevenue, cur)],
    ["Verified revenue", money(m.verifiedRevenue, cur)],
    ["Ad spend", money(m.costs.adSpend, cur)],
    ["Production", money(m.costs.production, cur)],
    ["Influencers", money(m.costs.influencer, cur)],
    ["Agency fees", money(m.costs.agencyFees, cur)],
    ["Other costs", money(m.costs.other, cur)],
    ["Total investment", money(m.totalInvestment, cur)],
    ["Profit", money(m.profit, cur)],
    ["ROI", pct(m.roi)],
    ["ROAS", mult(m.roas)],
    ["Profit margin", pct(m.profitMargin)],
  ];
}

function campaignTable(rows: Awaited<ReturnType<typeof getCampaignRollup>>, cur: string, showClient: boolean): ReportTable {
  const cols: ReportColumn[] = [
    { label: "Campaign", width: showClient ? 0.21 : 0.3, xlsxWidth: 30 },
    ...(showClient ? [{ label: "Client", width: 0.14, xlsxWidth: 22 }] : []),
    { label: "Net revenue", width: 0.14, align: "right" as const, xlsxWidth: 16 },
    { label: "Investment", width: 0.14, align: "right" as const, xlsxWidth: 16 },
    { label: "Profit", width: 0.14, align: "right" as const, xlsxWidth: 16 },
    { label: "ROI", width: 0.09, align: "right" as const, xlsxWidth: 10 },
    { label: "ROAS", width: 0.07, align: "right" as const, xlsxWidth: 10 },
    { label: "Budget", width: 0.07, align: "right" as const, xlsxWidth: 12 },
  ];
  const body = rows.map((r) => {
    const m = campaignMetrics(r);
    return [
      txt(r.campaign_name), ...(showClient ? [txt(r.client_name)] : []),
      money(m.netRevenue, cur), money(m.totalInvestment, cur), money(m.profit, cur), pct(m.roi), mult(m.roas),
      m.hasBudget && !m.approvedBudget.isZero() ? pct(m.budgetUtilization) : txt("—"),
    ];
  });
  const t = sumCampaigns(rows);
  return {
    name: "Campaigns", title: "Campaign comparison", columns: cols, rows: body,
    total: rows.length > 1 ? [txt("Total"), ...(showClient ? [txt("")] : []), money(t.netRevenue, cur), money(t.totalInvestment, cur), money(t.profit, cur), pct(t.roi), mult(t.roas), pct(t.budgetUtilization)] : undefined,
  };
}

function trendTable(trend: Awaited<ReturnType<typeof getMonthlyTrend>>, cur: string, agency: boolean): ReportTable {
  const cols: ReportColumn[] = [
    { label: "Month", width: 0.2, xlsxWidth: 12 },
    { label: "Net revenue", width: agency ? 0.16 : 0.27, align: "right", xlsxWidth: 16 },
    { label: "Ad spend", width: agency ? 0.16 : 0.26, align: "right", xlsxWidth: 16 },
    { label: "Campaign costs", width: agency ? 0.16 : 0.27, align: "right", xlsxWidth: 16 },
    ...(agency ? [{ label: "Invoiced", width: 0.16, align: "right" as const, xlsxWidth: 16 }, { label: "Collected", width: 0.16, align: "right" as const, xlsxWidth: 16 }] : []),
  ];
  return {
    name: "Monthly", title: "Monthly trend", columns: cols,
    rows: trend.map((t) => [
      txt(t.period), money(t.net_revenue, cur), money(t.ad_spend, cur), money(t.total_costs, cur),
      ...(agency ? [money(t.agency_invoiced, cur), money(t.collected, cur)] : []),
    ]),
  };
}

function breakdownTable(rows: Awaited<ReturnType<typeof getExpenseBreakdown>>, cur: string): ReportTable {
  const byCat = new Map<string, { amount: Decimal; client: Decimal; agency: Decimal; entries: number }>();
  for (const b of rows) {
    const s = byCat.get(b.category) ?? { amount: toDecimal(0), client: toDecimal(0), agency: toDecimal(0), entries: 0 };
    s.amount = s.amount.plus(b.amount);
    if (b.paid_by === "client") s.client = s.client.plus(b.amount); else s.agency = s.agency.plus(b.amount);
    s.entries += Number(b.entries);
    byCat.set(b.category, s);
  }
  const list = [...byCat].sort((a, b) => b[1].amount.comparedTo(a[1].amount));
  const total = list.reduce((acc, [, s]) => acc.plus(s.amount), toDecimal(0));
  return {
    name: "Expenses", title: "Expenses by category", note: "Includes costs paid by the client and by MUSE.",
    columns: [
      { label: "Category", width: 0.28, xlsxWidth: 22 },
      { label: "Entries", width: 0.1, align: "right", xlsxWidth: 10 },
      { label: "Paid by client", width: 0.2, align: "right", xlsxWidth: 16 },
      { label: "Paid by MUSE", width: 0.2, align: "right", xlsxWidth: 16 },
      { label: "Total", width: 0.22, align: "right", xlsxWidth: 16 },
    ],
    rows: list.map(([k, s]) => [txt(CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] ?? k), count(s.entries), money(s.client, cur), money(s.agency, cur), money(s.amount, cur)]),
    total: list.length ? [txt("Total"), txt(""), txt(""), txt(""), money(total, cur)] : undefined,
  };
}

function varianceTable(m: CampaignMetrics, cur: string): ReportTable {
  const line = (label: string, e: Decimal, a: Decimal): Cell[] => {
    const v = variance(e, a);
    return [txt(label), money(e, cur), money(a, cur), moneyOrNa(v.variance, cur), { text: fmtSignedPct(v.variancePct), value: v.variancePct === null ? null : v.variancePct.toDecimalPlaces(4).toFixed(), fmt: "pct" }];
  };
  return {
    name: "Plan vs actual", title: "Expected vs actual", note: "Variance = actual − expected. Variance % is measured against the expected figure.",
    columns: [
      { label: "Line", width: 0.28, xlsxWidth: 22 },
      { label: "Expected", width: 0.18, align: "right", xlsxWidth: 16 },
      { label: "Actual", width: 0.18, align: "right", xlsxWidth: 16 },
      { label: "Variance", width: 0.2, align: "right", xlsxWidth: 16 },
      { label: "Variance %", width: 0.16, align: "right", xlsxWidth: 12 },
    ],
    rows: [
      line("Net revenue", m.expected.revenue, m.netRevenue),
      line("Ad spend", m.expected.adSpend, m.costs.adSpend),
      line("Production", m.expected.production, m.costs.production),
      line("Influencers", m.expected.influencer, m.costs.influencer),
      line("Agency fees", m.expected.agencyFees, m.costs.agencyFees),
      line("Other costs", m.expected.other, m.costs.other),
      line("Total investment", m.expected.totalInvestment, m.totalInvestment),
      line("Profit", m.expected.profit, m.profit),
    ],
  };
}

function baseParams(ctx: SessionContext, range: DateRange, f: FinanceFilters): [string, string][] {
  return [
    ["Organization", ctx.organization.name],
    ["Period", `${formatDate(range.from)} – ${formatDate(range.to)}`],
    ["Currency", `${ctx.organization.base_currency} (entries converted at their frozen rate)${f.currency ? `; only entries recorded in ${f.currency}` : ""}`],
    ["Generated", `${formatDate(isoDateInTz(new Date(), ctx.organization.timezone))} by ${ctx.profile.full_name || ctx.profile.email}`],
  ];
}

const SOURCE_NOTE = "Revenue counts only sales recorded in the ledger, net of refunds; voided entries are excluded. Platform-reported conversion values are never counted as sales. N/A means the figure needs a non-zero denominator.";

/** Builds a report. Returns null when the requested client or campaign does not exist (or is not visible). */
export async function buildReport(ctx: SessionContext, scope: ReportScope, id: string | undefined, f: FinanceFilters): Promise<Report | null> {
  const cur = ctx.organization.base_currency;
  const stamp = `${f.range.from}_${f.range.to}`;

  if (scope === "campaign") {
    if (!id) return null;
    const campaign = await getCampaign(ctx, id);
    if (!campaign) return null;
    const cf: FinanceFilters = { range: f.range, campaign: id };
    const [life, period, trend, breakdown] = await Promise.all([
      getCampaignRollup(ctx, cf, { dates: false }), getCampaignRollup(ctx, cf), getMonthlyTrend(ctx, cf), getExpenseBreakdown(ctx, cf, { dates: false }),
    ]);
    if (!life[0]) return null;
    const m = campaignMetrics(life[0]);
    const p = campaignMetrics(period[0] ?? life[0]);
    return {
      title: `Campaign report — ${campaign.name}`,
      subtitle: campaign.client?.name ?? "",
      fileStem: `campaign-${campaign.name}-${stamp}`,
      parameters: [...baseParams(ctx, f.range, cf), ["Campaign dates", `${campaign.start_date ? formatDate(campaign.start_date) : "—"} – ${campaign.end_date ? formatDate(campaign.end_date) : "ongoing"}`]],
      sections: [
        { heading: "Whole campaign", note: "All non-voided entries for the campaign, whatever the period.", pairs: [
          ...summaryPairs(m, cur),
          ["Approved budget", money(m.approvedBudget, cur)],
          ["Budget used", m.hasBudget && !m.approvedBudget.isZero() ? pct(m.budgetUtilization) : txt("No approved budget")],
          ["Orders", count(life[0].orders)],
          ["Average order value", moneyOrNa(m.aov, cur)],
          ["New customers", count(life[0].new_customers)],
          ["Cost per new customer", moneyOrNa(m.cac, cur)],
        ] },
        ...(m.hasBudget ? [{ heading: "Expected vs actual", table: varianceTable(m, cur) }] : []),
        { heading: "Costs by category", table: breakdownTable(breakdown, cur) },
        { heading: "Selected period", note: "Platform-reported delivery figures, as entered; not verified.", pairs: [
          ["Net revenue in period", money(p.netRevenue, cur)],
          ["Investment in period", money(p.totalInvestment, cur)],
          ["Impressions", count(p.delivery.impressions)],
          ["Clicks", count(p.delivery.clicks)],
          ["CTR", pct(p.delivery.ctr)],
          ["Conversions", count(p.delivery.conversions)],
          ["Reported spend", money(p.delivery.reportedSpend, cur)],
          ["CPM", moneyOrNa(p.delivery.cpm, cur)],
          ["CPC", moneyOrNa(p.delivery.cpc, cur)],
          ["CPA", moneyOrNa(p.delivery.cpa, cur)],
          ["CPL", moneyOrNa(p.delivery.cpl, cur)],
        ] },
        { heading: "Monthly trend", table: trendTable(trend, cur, false) },
        { heading: "Notes", note: SOURCE_NOTE },
      ],
    };
  }

  if (scope === "client") {
    if (!id) return null;
    const client = await getClientBasics(ctx, id);
    if (!client) return null;
    const cf: FinanceFilters = { ...f, client: id, campaign: undefined };
    const [rollup, trend, summary, breakdown, payments] = await Promise.all([
      getCampaignRollup(ctx, cf), getMonthlyTrend(ctx, cf), getAgencySummary(ctx, cf), getExpenseBreakdown(ctx, cf), listClientPayments(ctx, id),
    ]);
    const m = sumCampaigns(rollup);
    const a = agencyPosition(summary);
    return {
      title: `Client report — ${client.name}`,
      subtitle: client.industry ?? "",
      fileStem: `client-${client.name}-${stamp}`,
      parameters: baseParams(ctx, f.range, cf),
      sections: [
        { heading: "Campaign results", note: "The client's sales and the costs invested in their campaigns. Not MUSE income.", pairs: summaryPairs(m, cur) },
        { heading: "Campaigns", table: campaignTable(rollup.filter((r) => !campaignMetrics(r).totalInvestment.plus(campaignMetrics(r).netRevenue).isZero()), cur, false) },
        { heading: "MUSE billing", pairs: [
          ["Invoiced in period", money(a.invoiced, cur)],
          ["Payments received in period", money(a.collected, cur)],
          ["Outstanding now", money(a.outstanding, cur)],
          ["Overdue now", money(a.overdue, cur)],
        ] },
        { heading: "Recent payments", table: {
          name: "Payments", title: "Recent payments",
          columns: [
            { label: "Date", width: 0.2, xlsxWidth: 12 }, { label: "Invoice", width: 0.25, xlsxWidth: 16 },
            { label: "Method", width: 0.25, xlsxWidth: 16 }, { label: "Amount", width: 0.3, align: "right", xlsxWidth: 16 },
          ],
          rows: payments.map((p) => [txt(formatDate(p.paid_at)), txt(p.invoice?.invoice_number ?? "—"),
            txt(PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? p.method), money(p.amount, p.currency)]),
        } },
        { heading: "Costs by category", table: breakdownTable(breakdown, cur) },
        { heading: "Monthly trend", table: trendTable(trend, cur, true) },
        { heading: "Notes", note: SOURCE_NOTE },
      ],
    };
  }

  const [rollup, trend, summary, breakdown] = await Promise.all([
    getCampaignRollup(ctx, f), getMonthlyTrend(ctx, f), getAgencySummary(ctx, f), getExpenseBreakdown(ctx, f),
  ]);
  const m = sumCampaigns(rollup);
  const a = agencyPosition(summary);
  return {
    title: "Agency financial report",
    subtitle: ctx.organization.name,
    fileStem: `agency-${stamp}`,
    parameters: baseParams(ctx, f.range, f),
    sections: [
      { heading: "MUSE agency finances", note: "What MUSE billed and the costs MUSE carried. Kept separate from client campaign revenue.", pairs: [
        ["Agency revenue (invoiced)", money(a.invoiced, cur)],
        ["Collected", money(a.collected, cur)],
        ["Collection rate", pct(a.collectionRate)],
        ["Outstanding now", money(a.outstanding, cur)],
        ["Overdue now", money(a.overdue, cur)],
        ["Costs MUSE carried", money(a.costs, cur)],
        ["Of which internal (no client)", money(summary.internal_expenses, cur)],
        ["Agency profit", money(a.profit, cur)],
        ["Agency margin", pct(a.margin)],
        ["Unpaid expenses", money(summary.unpaid_expenses, cur)],
      ] },
      { heading: "Campaign results (all clients)", note: "Client sales and the costs invested to achieve them. Not MUSE income.", pairs: summaryPairs(m, cur) },
      { heading: "Campaigns", table: campaignTable(rollup.filter((r) => !campaignMetrics(r).totalInvestment.plus(campaignMetrics(r).netRevenue).isZero()), cur, true) },
      { heading: "Costs by category", table: breakdownTable(breakdown, cur) },
      { heading: "Monthly trend", table: trendTable(trend, cur, true) },
      { heading: "Notes", note: SOURCE_NOTE },
    ],
  };
}

/** Reads report parameters from the URL (shared by the page and the export route). */
export function parseReportParams(params: Record<string, string | string[] | undefined>, ctx: SessionContext) {
  const f = parseFinanceFilters(params, ctx);
  const raw = typeof params.scope === "string" ? params.scope : undefined;
  const scope: ReportScope = (REPORT_SCOPES as readonly string[]).includes(raw ?? "") ? (raw as ReportScope) : "agency";
  const id = scope === "client" ? f.client : scope === "campaign" ? f.campaign : undefined;
  const filters: FinanceFilters = { range: f.range, currency: f.currency, client: scope === "client" ? f.client : undefined };
  return { scope, id, filters };
}

/** Query string for the export route, carrying only what the report uses. */
export function reportQuery(scope: ReportScope, id: string | undefined, f: FinanceFilters, format: "pdf" | "xlsx") {
  const q = new URLSearchParams({ format, scope, from: f.range.from, to: f.range.to, range: "custom" });
  if (scope === "client" && id) q.set("client", id);
  if (scope === "campaign" && id) q.set("campaign", id);
  if (f.currency) q.set("currency", f.currency);
  return q.toString();
}
