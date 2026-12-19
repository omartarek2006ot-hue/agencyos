import { Decimal, toDecimal, type MoneyInput } from "@/lib/money";

/**
 * AgencyOS financial calculation engine.
 *
 * Every formula from the specification lives here, in one place, on decimal.js.
 * Inputs are exact strings from Postgres NUMERIC. A ratio whose denominator is
 * zero is `null`, displayed as "N/A" — never 0, Infinity or NaN.
 *
 * Perspectives are kept apart: campaign revenue is the client's sales; agency
 * fees are a campaign *cost* to the client and MUSE's own revenue comes only
 * from invoices (see agencyPosition()).
 */

export type Ratio = Decimal | null;

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);
const THOUSAND = new Decimal(1000);

/** a / b, or null when b is zero. */
export function ratio(numerator: MoneyInput, denominator: MoneyInput): Ratio {
  const den = toDecimal(denominator);
  if (den.isZero()) return null;
  return toDecimal(numerator).div(den);
}

/** (a / b) × 100, or null when b is zero. */
export function pct(numerator: MoneyInput, denominator: MoneyInput): Ratio {
  const r = ratio(numerator, denominator);
  return r === null ? null : r.times(HUNDRED);
}

// --- Spec section E formulas --------------------------------------------------

export type CostBuckets = {
  adSpend: MoneyInput;
  production: MoneyInput;
  influencer: MoneyInput;
  agencyFees: MoneyInput;
  other: MoneyInput;
};

/** Advertising spend + Production + Influencer + Agency fees + Other. */
export function totalInvestment(c: CostBuckets): Decimal {
  return toDecimal(c.adSpend).plus(toDecimal(c.production)).plus(toDecimal(c.influencer))
    .plus(toDecimal(c.agencyFees)).plus(toDecimal(c.other));
}
/** Gross revenue − Refunds. */
export const netRevenue = (gross: MoneyInput, refunds: MoneyInput) => toDecimal(gross).minus(toDecimal(refunds));
/** Net revenue − Total investment. */
export const campaignProfit = (net: MoneyInput, investment: MoneyInput) => toDecimal(net).minus(toDecimal(investment));
/** (Profit / Total investment) × 100. */
export const roi = (profit: MoneyInput, investment: MoneyInput) => pct(profit, investment);
/** Attributed advertising revenue / Advertising spend (a multiplier, e.g. 3.2×). */
export const roas = (attributedRevenue: MoneyInput, adSpend: MoneyInput) => ratio(attributedRevenue, adSpend);
/** (Profit / Net revenue) × 100. */
export const profitMargin = (profit: MoneyInput, net: MoneyInput) => pct(profit, net);
/** (Actual spending / Approved budget) × 100. */
export const budgetUtilization = (actual: MoneyInput, approved: MoneyInput) => pct(actual, approved);
/** (Spend / Impressions) × 1000. */
export const cpm = (spend: MoneyInput, impressions: MoneyInput) => {
  const r = ratio(spend, impressions);
  return r === null ? null : r.times(THOUSAND);
};
/** Spend / Clicks. */
export const cpc = (spend: MoneyInput, clicks: MoneyInput) => ratio(spend, clicks);
/** (Clicks / Impressions) × 100. */
export const ctr = (clicks: MoneyInput, impressions: MoneyInput) => pct(clicks, impressions);
/** Spend / Conversions. */
export const cpa = (spend: MoneyInput, conversions: MoneyInput) => ratio(spend, conversions);
/** Spend / Leads. */
export const cpl = (spend: MoneyInput, leads: MoneyInput) => ratio(spend, leads);
/** (Conversions / Clicks) × 100. */
export const conversionRate = (conversions: MoneyInput, clicks: MoneyInput) => pct(conversions, clicks);
/** Customer acquisition costs / New customers. */
export const cac = (acquisitionCosts: MoneyInput, newCustomers: MoneyInput) => ratio(acquisitionCosts, newCustomers);
/** Net sales revenue / Number of orders. */
export const aov = (netSales: MoneyInput, orders: MoneyInput) => ratio(netSales, orders);

// --- Expected vs actual (spec section F) -----------------------------------------

export type Variance = { expected: Ratio; actual: Ratio; variance: Ratio; variancePct: Ratio };

/** actual − expected, and the change as a % of expected (null when expected is 0 or either side is N/A). */
export function variance(expected: Ratio | MoneyInput, actual: Ratio | MoneyInput): Variance {
  const e = expected === null ? null : toDecimal(expected as MoneyInput);
  const a = actual === null ? null : toDecimal(actual as MoneyInput);
  if (e === null || a === null) return { expected: e, actual: a, variance: null, variancePct: null };
  const v = a.minus(e);
  return { expected: e, actual: a, variance: v, variancePct: e.isZero() ? null : v.div(e.abs()).times(HUNDRED) };
}

// --- Campaign model ------------------------------------------------------------------

/** One row of finance_campaign_rollup() (money as base-currency strings). */
export type CampaignRollupRow = {
  campaign_id: string;
  campaign_name: string;
  client_id: string;
  client_name: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  gross_revenue: string;
  refunds: string;
  net_revenue: string;
  attributed_revenue: string;
  verified_revenue: string;
  unverified_count: number;
  orders: number;
  new_customers: number;
  ad_spend: string;
  production: string;
  influencer: string;
  agency_fees: string;
  other_costs: string;
  has_budget: boolean;
  approved_budget: string;
  expected_revenue: string;
  expected_ad_spend: string;
  expected_production: string;
  expected_influencer: string;
  expected_agency_fees: string;
  expected_other: string;
  budget_currency: string | null;
  impressions: number;
  clicks: number;
  conversions: string;
  leads: number;
  reported_spend: string;
};

export type PerformanceStatus = "no_activity" | "over_budget" | "loss" | "below_plan" | "on_track";

export type CampaignMetrics = {
  grossRevenue: Decimal;
  refunds: Decimal;
  netRevenue: Decimal;
  attributedRevenue: Decimal;
  verifiedRevenue: Decimal;
  costs: { adSpend: Decimal; production: Decimal; influencer: Decimal; agencyFees: Decimal; other: Decimal };
  totalInvestment: Decimal;
  profit: Decimal;
  roi: Ratio;
  roas: Ratio;
  profitMargin: Ratio;
  approvedBudget: Decimal;
  budgetUtilization: Ratio;
  aov: Ratio;
  cac: Ratio;
  delivery: { impressions: Decimal; clicks: Decimal; conversions: Decimal; leads: Decimal; reportedSpend: Decimal;
    cpm: Ratio; cpc: Ratio; ctr: Ratio; cpa: Ratio; cpl: Ratio; conversionRate: Ratio };
  hasBudget: boolean;
  expected: {
    revenue: Decimal; adSpend: Decimal; production: Decimal; influencer: Decimal; agencyFees: Decimal; other: Decimal;
    totalInvestment: Decimal; profit: Decimal; roi: Ratio; roas: Ratio; profitMargin: Ratio;
  };
  status: PerformanceStatus;
};

type Summable = Pick<CampaignRollupRow,
  | "gross_revenue" | "refunds" | "attributed_revenue" | "verified_revenue" | "orders" | "new_customers"
  | "ad_spend" | "production" | "influencer" | "agency_fees" | "other_costs" | "has_budget" | "approved_budget"
  | "expected_revenue" | "expected_ad_spend" | "expected_production" | "expected_influencer" | "expected_agency_fees"
  | "expected_other" | "impressions" | "clicks" | "conversions" | "leads" | "reported_spend"> & { status?: string };

/** Campaigns still running are not judged "below plan": their actuals are not final. */
const IN_PROGRESS = new Set(["planning", "active", "on_hold"]);

export function campaignMetrics(r: Summable): CampaignMetrics {
  const gross = toDecimal(r.gross_revenue);
  const refunds = toDecimal(r.refunds);
  const net = netRevenue(gross, refunds);
  const costs = {
    adSpend: toDecimal(r.ad_spend), production: toDecimal(r.production), influencer: toDecimal(r.influencer),
    agencyFees: toDecimal(r.agency_fees), other: toDecimal(r.other_costs),
  };
  const investment = totalInvestment(costs);
  const profit = campaignProfit(net, investment);
  const attributed = toDecimal(r.attributed_revenue);

  const exp = {
    revenue: toDecimal(r.expected_revenue), adSpend: toDecimal(r.expected_ad_spend), production: toDecimal(r.expected_production),
    influencer: toDecimal(r.expected_influencer), agencyFees: toDecimal(r.expected_agency_fees), other: toDecimal(r.expected_other),
  };
  const expInvestment = totalInvestment(exp);
  const expProfit = campaignProfit(exp.revenue, expInvestment);
  const approved = toDecimal(r.approved_budget);
  const utilization = budgetUtilization(investment, approved);

  const spend = toDecimal(r.reported_spend);
  const delivery = {
    impressions: toDecimal(r.impressions), clicks: toDecimal(r.clicks), conversions: toDecimal(r.conversions),
    leads: toDecimal(r.leads), reportedSpend: spend,
  };

  let status: PerformanceStatus = "on_track";
  if (investment.isZero() && net.isZero()) status = "no_activity";
  else if (utilization !== null && utilization.greaterThan(HUNDRED)) status = "over_budget";
  else if (profit.isNegative() && !investment.isZero()) status = "loss";
  else if (r.has_budget && !exp.revenue.isZero() && profit.lessThan(expProfit) && !(r.status && IN_PROGRESS.has(r.status))) status = "below_plan";

  return {
    grossRevenue: gross,
    refunds,
    netRevenue: net,
    attributedRevenue: attributed,
    verifiedRevenue: toDecimal(r.verified_revenue),
    costs,
    totalInvestment: investment,
    profit,
    roi: roi(profit, investment),
    roas: roas(attributed, costs.adSpend),
    profitMargin: profitMargin(profit, net),
    approvedBudget: approved,
    budgetUtilization: utilization,
    aov: aov(net, r.orders),
    cac: cac(investment, r.new_customers),
    delivery: {
      ...delivery,
      cpm: cpm(spend, delivery.impressions),
      cpc: cpc(spend, delivery.clicks),
      ctr: ctr(delivery.clicks, delivery.impressions),
      cpa: cpa(spend, delivery.conversions),
      cpl: cpl(spend, delivery.leads),
      conversionRate: conversionRate(delivery.conversions, delivery.clicks),
    },
    hasBudget: r.has_budget,
    expected: {
      ...exp,
      totalInvestment: expInvestment,
      profit: expProfit,
      roi: roi(expProfit, expInvestment),
      roas: roas(exp.revenue, exp.adSpend),
      profitMargin: profitMargin(expProfit, exp.revenue),
    },
    status,
  };
}

const MONEY_KEYS = [
  "gross_revenue", "refunds", "attributed_revenue", "verified_revenue", "ad_spend", "production", "influencer",
  "agency_fees", "other_costs", "approved_budget", "expected_revenue", "expected_ad_spend", "expected_production",
  "expected_influencer", "expected_agency_fees", "expected_other", "conversions", "reported_spend",
] as const;
const COUNT_KEYS = ["orders", "new_customers", "impressions", "clicks", "leads"] as const;

/**
 * Totals across campaigns. Ratios are recomputed from the summed amounts
 * (i.e. investment-weighted), never averaged from per-campaign percentages.
 */
export function sumCampaigns(rows: Summable[]): CampaignMetrics {
  const acc = {} as Record<string, Decimal>;
  for (const k of [...MONEY_KEYS, ...COUNT_KEYS]) acc[k] = ZERO;
  for (const r of rows) {
    for (const k of [...MONEY_KEYS, ...COUNT_KEYS]) acc[k] = acc[k].plus(toDecimal(r[k] as MoneyInput));
  }
  const total = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, v.toFixed()])) as unknown as Summable;
  return campaignMetrics({ ...total, has_budget: rows.some((r) => r.has_budget) });
}

// --- MUSE's own position -----------------------------------------------------------------

export type AgencySummary = {
  invoiced: string;
  collected: string;
  outstanding: string;
  outstanding_count: number;
  overdue: string;
  overdue_count: number;
  agency_expenses: string;
  internal_expenses: string;
  unpaid_expenses: string;
  all_expenses: string;
};

/** MUSE profit = invoiced agency revenue − costs MUSE bears. Never mixed with campaign revenue. */
export function agencyPosition(s: AgencySummary) {
  const invoiced = toDecimal(s.invoiced);
  const costs = toDecimal(s.agency_expenses);
  const profit = invoiced.minus(costs);
  return {
    invoiced,
    collected: toDecimal(s.collected),
    outstanding: toDecimal(s.outstanding),
    overdue: toDecimal(s.overdue),
    costs,
    profit,
    margin: profitMargin(profit, invoiced),
    collectionRate: pct(s.collected, s.invoiced),
  };
}

// --- Display ---------------------------------------------------------------------------------

export const NA = "N/A";

export function fmtPct(v: Ratio, decimals = 1): string {
  return v === null ? NA : `${v.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals)}%`;
}
export function fmtMultiple(v: Ratio, decimals = 2): string {
  return v === null ? NA : `${v.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals)}×`;
}
export function fmtSignedPct(v: Ratio, decimals = 1): string {
  if (v === null) return NA;
  const s = v.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  return `${s.isPositive() && !s.isZero() ? "+" : ""}${s.toFixed(decimals)}%`;
}
export function fmtCount(v: MoneyInput): string {
  const d = toDecimal(v);
  return d.isInteger() ? d.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ",") : d.toFixed(2);
}

export const STATUS_LABEL: Record<PerformanceStatus, string> = {
  no_activity: "No activity",
  over_budget: "Over budget",
  loss: "Loss-making",
  below_plan: "Below plan",
  on_track: "On track",
};
