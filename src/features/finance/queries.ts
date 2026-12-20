import "server-only";
import Decimal from "decimal.js";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { resolveDateRange, type DateRange } from "@/lib/date-range";
import { ilikeTerm, one, pageParam, pick, rangeFor, uuidParam, PAGE_SIZE, type SearchParams } from "@/lib/list-params";
import { isoDateInTz, todayInTz } from "@/lib/tz";
import type { AgencySummary, CampaignRollupRow } from "@/lib/finance/calc";
import {
  AD_PLATFORMS, ATTRIBUTION_STATUSES, EXPENSE_CATEGORIES, EXPENSE_PAYMENT_STATUSES, VERIFICATION_STATUSES, type AdPlatform,
} from "./schema";

// --- Filters ---------------------------------------------------------------------

export type FinanceFilters = {
  range: DateRange;
  client?: string;
  campaign?: string;
  platform?: AdPlatform;
  currency?: string;
};

export function parseFinanceFilters(params: SearchParams, ctx: SessionContext, fallback: "12m" | "ytd" | "30d" = "12m"): FinanceFilters {
  const currency = one(params, "currency");
  return {
    range: resolveDateRange({ range: one(params, "range"), from: one(params, "from"), to: one(params, "to") }, todayInTz(ctx.organization.timezone), fallback),
    client: uuidParam(params, "client"),
    campaign: uuidParam(params, "campaign"),
    platform: pick(params, "platform", AD_PLATFORMS),
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : undefined,
  };
}

function rpcArgs(ctx: SessionContext, f: FinanceFilters, opts: { dates?: boolean } = {}) {
  const dates = opts.dates ?? true;
  return {
    p_org: ctx.organization.id,
    p_from: dates ? f.range.from : null,
    p_to: dates ? f.range.to : null,
    p_client: f.client ?? null,
    p_campaign: f.campaign ?? null,
    p_platform: f.platform ?? null,
    p_currency: f.currency ?? null,
  };
}

// --- Options -----------------------------------------------------------------------

export type FinanceOptions = {
  clients: { id: string; name: string }[];
  campaigns: { id: string; name: string; client_id: string; currency: string; status: string }[];
  currencies: string[];
  baseCurrency: string;
};

export async function getFinanceOptions(ctx: SessionContext): Promise<FinanceOptions> {
  const supabase = await createClient();
  const [clients, campaigns, currencies] = await Promise.all([
    supabase.from("clients").select("id, name").eq("organization_id", ctx.organization.id).neq("status", "archived").order("name"),
    supabase.from("projects").select("id, name, client_id, currency, status").eq("organization_id", ctx.organization.id)
      .eq("kind", "campaign").order("name"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
  ]);
  return {
    clients: clients.data ?? [],
    campaigns: campaigns.data ?? [],
    currencies: (currencies.data ?? []).map((c) => c.code as string),
    baseCurrency: ctx.organization.base_currency,
  };
}

// --- Aggregates ----------------------------------------------------------------------

export async function getCampaignRollup(ctx: SessionContext, f: FinanceFilters, opts: { dates?: boolean } = {}): Promise<CampaignRollupRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_campaign_rollup", rpcArgs(ctx, f, opts));
  if (error) throw new Error(`Could not load campaign financials: ${error.message}`);
  return (data ?? []) as CampaignRollupRow[];
}

export type TrendPoint = { period: string; net_revenue: string; ad_spend: string; total_costs: string; agency_invoiced: string; collected: string };

export async function getMonthlyTrend(ctx: SessionContext, f: FinanceFilters): Promise<TrendPoint[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_monthly_trend", rpcArgs(ctx, f));
  if (error) throw new Error(`Could not load the revenue trend: ${error.message}`);
  return (data ?? []) as TrendPoint[];
}

export type BreakdownRow = { category: (typeof EXPENSE_CATEGORIES)[number]; scope: "campaign" | "client" | "internal"; paid_by: "client" | "agency"; amount: string; entries: number };

export async function getExpenseBreakdown(ctx: SessionContext, f: FinanceFilters, opts: { dates?: boolean } = {}): Promise<BreakdownRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_expense_breakdown", rpcArgs(ctx, f, opts));
  if (error) throw new Error(`Could not load the expense breakdown: ${error.message}`);
  return (data ?? []) as BreakdownRow[];
}

export async function getAgencySummary(ctx: SessionContext, f: FinanceFilters): Promise<AgencySummary> {
  const supabase = await createClient();
  await supabase.rpc("refresh_overdue_invoices", { org: ctx.organization.id });
  const { data, error } = await supabase.rpc("finance_agency_summary", {
    p_org: ctx.organization.id, p_from: f.range.from, p_to: f.range.to, p_client: f.client ?? null, p_currency: f.currency ?? null,
  });
  if (error) throw new Error(`Could not load agency finances: ${error.message}`);
  return data as AgencySummary;
}

// --- Ledger --------------------------------------------------------------------------------

export function parseLedgerParams(params: SearchParams, ctx: SessionContext) {
  return {
    ...parseFinanceFilters(params, ctx),
    q: one(params, "q"),
    category: pick(params, "category", EXPENSE_CATEGORIES),
    attribution: pick(params, "attribution", ATTRIBUTION_STATUSES),
    verification: pick(params, "verification", VERIFICATION_STATUSES),
    payment: pick(params, "payment", EXPENSE_PAYMENT_STATUSES),
    scope: pick(params, "scope", ["client", "internal"] as const),
    voided: one(params, "voided") === "1",
    page: pageParam(params),
  };
}
export type LedgerParams = ReturnType<typeof parseLedgerParams>;

export type RevenueRow = {
  id: string;
  revenue_date: string;
  amount: string;
  refunds_total: string;
  net_amount: string;
  net_base: string;
  currency: string;
  exchange_rate: string;
  source: string;
  attribution_status: string;
  verification_status: string;
  ad_platform: string | null;
  order_reference: string | null;
  orders_count: number | null;
  new_customers: number | null;
  description: string | null;
  voided_at: string | null;
  void_reason: string | null;
  adjustment_total: string;
  client: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
};

const REVENUE_COLS = `id, revenue_date, amount:amount::text, refunds_total:refunds_total::text, net_amount:net_amount::text,
  net_base:net_base::text, currency, exchange_rate:exchange_rate::text, source, attribution_status, verification_status, ad_platform,
  order_reference, orders_count, new_customers, description, voided_at, void_reason, adjustment_total:adjustment_total::text,
  client:clients(id, name), campaign:projects(id, name)`;

export async function listRevenues(ctx: SessionContext, p: LedgerParams) {
  const supabase = await createClient();
  let q = supabase.from("financial_revenues").select(REVENUE_COLS, { count: "exact" })
    .eq("organization_id", ctx.organization.id)
    .gte("revenue_date", p.range.from).lte("revenue_date", p.range.to);
  q = p.voided ? q.not("voided_at", "is", null) : q.is("voided_at", null);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.campaign) q = q.eq("campaign_id", p.campaign);
  if (p.platform) q = q.eq("ad_platform", p.platform);
  if (p.currency) q = q.eq("currency", p.currency);
  if (p.attribution) q = q.eq("attribution_status", p.attribution);
  if (p.verification) q = q.eq("verification_status", p.verification);
  if (p.q) q = q.or(`order_reference.ilike.${ilikeTerm(p.q)},description.ilike.${ilikeTerm(p.q)}`);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await q.order("revenue_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to);
  if (error) throw new Error(`Could not load revenue: ${error.message}`);
  return { rows: (data ?? []) as unknown as RevenueRow[], total: count ?? 0, pageSize: PAGE_SIZE };
}

export type ExpenseRow = {
  id: string;
  expense_date: string;
  category: (typeof EXPENSE_CATEGORIES)[number];
  amount: string;
  net_amount: string;
  amount_base: string;
  currency: string;
  exchange_rate: string;
  description: string;
  vendor: string | null;
  paid_by: "client" | "agency";
  payment_status: string;
  payment_method: string | null;
  ad_platform: string | null;
  receipt_name: string | null;
  voided_at: string | null;
  void_reason: string | null;
  adjustment_total: string;
  client: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
};

const EXPENSE_COLS = `id, expense_date, category, amount:amount::text, net_amount:net_amount::text, amount_base:amount_base::text, currency,
  exchange_rate:exchange_rate::text, description, vendor, paid_by, payment_status, payment_method, ad_platform, receipt_name,
  voided_at, void_reason, adjustment_total:adjustment_total::text, client:clients(id, name), campaign:projects(id, name)`;

export async function listExpenses(ctx: SessionContext, p: LedgerParams) {
  const supabase = await createClient();
  let q = supabase.from("financial_expenses").select(EXPENSE_COLS, { count: "exact" })
    .eq("organization_id", ctx.organization.id)
    .gte("expense_date", p.range.from).lte("expense_date", p.range.to);
  q = p.voided ? q.not("voided_at", "is", null) : q.is("voided_at", null);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.scope === "internal") q = q.is("client_id", null);
  if (p.scope === "client") q = q.not("client_id", "is", null);
  if (p.campaign) q = q.eq("campaign_id", p.campaign);
  if (p.platform) q = q.eq("ad_platform", p.platform);
  if (p.currency) q = q.eq("currency", p.currency);
  if (p.category) q = q.eq("category", p.category);
  if (p.payment) q = q.eq("payment_status", p.payment);
  if (p.q) q = q.or(`description.ilike.${ilikeTerm(p.q)},vendor.ilike.${ilikeTerm(p.q)}`);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await q.order("expense_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to);
  if (error) throw new Error(`Could not load expenses: ${error.message}`);
  return { rows: (data ?? []) as unknown as ExpenseRow[], total: count ?? 0, pageSize: PAGE_SIZE };
}

export type EntryHistory = {
  adjustments: { id: string; kind: string; amount_delta: string; adjustment_date: string; reason: string; created_at: string; author: string | null }[];
  audit: { id: number; action: string; changed_fields: string[] | null; created_at: string; actor: string | null }[];
};

/** Adjustments and audit trail of one revenue or expense entry. */
export async function getEntryHistory(ctx: SessionContext, kind: "revenue" | "expense", id: string): Promise<EntryHistory> {
  const supabase = await createClient();
  const [adj, audit] = await Promise.all([
    supabase.from("financial_adjustments")
      .select("id, kind, amount_delta:amount_delta::text, adjustment_date, reason, created_at, author:profiles(full_name)")
      .eq("organization_id", ctx.organization.id).eq(kind === "revenue" ? "revenue_id" : "expense_id", id)
      .order("created_at"),
    ctx.permissions.has("audit.read")
      ? supabase.from("financial_audit_logs").select("id, action, changed_fields, created_at, actor:profiles(full_name)")
          .eq("organization_id", ctx.organization.id).eq("record_id", id).order("created_at").limit(50)
      : Promise.resolve({ data: [] }),
  ]);
  return {
    adjustments: (adj.data ?? []).map((a) => ({ ...a, author: (a.author as unknown as { full_name: string } | null)?.full_name ?? null })) as EntryHistory["adjustments"],
    audit: ((audit.data ?? []) as { id: number; action: string; changed_fields: string[] | null; created_at: string; actor: unknown }[])
      .map((a) => ({ ...a, actor: (a.actor as { full_name: string } | null)?.full_name ?? null })),
  };
}

// --- Rates, budgets, performance, profiles ----------------------------------------------------

export type RateRow = { id: string; currency: string; rate_to_base: string; effective_date: string; source: string; notes: string | null };

export async function listRates(ctx: SessionContext): Promise<RateRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("currency_rates")
    .select("id, currency, rate_to_base:rate_to_base::text, effective_date, source, notes")
    .eq("organization_id", ctx.organization.id).order("currency").order("effective_date", { ascending: false });
  if (error) throw new Error(`Could not load currency rates: ${error.message}`);
  return (data ?? []) as RateRow[];
}

export type BudgetRow = {
  id: string; currency: string; exchange_rate: string; approved_budget: string; expected_revenue: string; expected_ad_spend: string;
  expected_production: string; expected_influencer: string; expected_agency_fees: string; expected_other: string; notes: string | null;
  updated_at: string;
};

export async function getBudget(ctx: SessionContext, campaignId: string): Promise<BudgetRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("campaign_budgets")
    .select(`id, currency, exchange_rate:exchange_rate::text, approved_budget:approved_budget::text, expected_revenue:expected_revenue::text,
      expected_ad_spend:expected_ad_spend::text, expected_production:expected_production::text, expected_influencer:expected_influencer::text,
      expected_agency_fees:expected_agency_fees::text, expected_other:expected_other::text, notes, updated_at`)
    .eq("organization_id", ctx.organization.id).eq("campaign_id", campaignId).maybeSingle();
  return (data as BudgetRow | null) ?? null;
}

export type PerformanceRow = {
  id: string; platform: string; performance_date: string; source: string; external_campaign_id: string | null;
  impressions: number; reach: number | null; clicks: number; conversions: string | null; leads: number; reported_spend: string;
  reported_conversion_value: string | null; reported_roas: string | null; currency: string; notes: string | null;
};

export async function listPerformance(ctx: SessionContext, campaignId: string, f?: FinanceFilters): Promise<PerformanceRow[]> {
  const supabase = await createClient();
  let q = supabase.from("ad_performance_daily")
    .select(`id, platform, performance_date, source, external_campaign_id, impressions, reach, clicks, conversions:conversions::text, leads,
      reported_spend:reported_spend::text, reported_conversion_value:reported_conversion_value::text, reported_roas:reported_roas::text, currency, notes`)
    .eq("organization_id", ctx.organization.id).eq("campaign_id", campaignId);
  if (f) q = q.gte("performance_date", f.range.from).lte("performance_date", f.range.to);
  if (f?.platform) q = q.eq("platform", f.platform);
  const { data, error } = await q.order("performance_date", { ascending: false }).limit(200);
  if (error) throw new Error(`Could not load ad performance: ${error.message}`);
  return (data ?? []) as PerformanceRow[];
}

export type FinancialProfile = {
  billing_currency: string | null; payment_terms_days: number; default_tax_rate: string; tax_registration_number: string | null;
  billing_email: string | null; billing_address: string | null; notes: string | null;
};

export async function getFinancialProfile(ctx: SessionContext, clientId: string): Promise<FinancialProfile | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("financial_profiles")
    .select("billing_currency, payment_terms_days, default_tax_rate:default_tax_rate::text, tax_registration_number, billing_email, billing_address, notes")
    .eq("organization_id", ctx.organization.id).eq("client_id", clientId).maybeSingle();
  return (data as FinancialProfile | null) ?? null;
}

export async function getCampaign(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("projects")
    .select("id, name, status, start_date, end_date, currency, budget:budget::text, client:clients(id, name)")
    .eq("organization_id", ctx.organization.id).eq("kind", "campaign").eq("id", id).maybeSingle();
  return data as unknown as {
    id: string; name: string; status: string; start_date: string | null; end_date: string | null; currency: string;
    budget: string | null; client: { id: string; name: string } | null;
  } | null;
}

export async function getClientBasics(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("clients").select("id, name, status, industry, logo_url")
    .eq("organization_id", ctx.organization.id).eq("id", id).maybeSingle();
  return data as { id: string; name: string; status: string; industry: string | null; logo_url: string | null } | null;
}

/** Recent payments for a client (MUSE billing perspective). */
export async function listClientPayments(ctx: SessionContext, clientId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("payments")
    .select("id, amount:amount::text, currency, paid_at, method, reference, invoice:invoices(id, invoice_number)")
    .eq("organization_id", ctx.organization.id).eq("client_id", clientId).is("voided_at", null)
    .order("paid_at", { ascending: false }).limit(10);
  return (data ?? []) as unknown as { id: string; amount: string; currency: string; paid_at: string; method: string; reference: string | null; invoice: { id: string; invoice_number: string } | null }[];
}

/** Options for the revenue / expense entry dialogs. */
export function entryOptions(ctx: SessionContext, o: FinanceOptions) {
  return {
    organizationId: ctx.organization.id,
    clients: o.clients,
    campaigns: o.campaigns,
    currencies: o.currencies,
    baseCurrency: o.baseCurrency,
    today: isoDateInTz(new Date(), ctx.organization.timezone),
  };
}

// --- Client-level figures --------------------------------------------------------------------

/** Revenue and costs recorded against a client but not linked to any campaign (base currency). */
export async function getUnlinkedTotals(ctx: SessionContext, f: FinanceFilters) {
  const supabase = await createClient();
  const args = rpcArgs(ctx, { ...f, campaign: undefined });
  const [rev, exp] = await Promise.all([
    supabase.rpc("fin_revenue_rows", args).select("client_id, campaign_id, net_base:net_base::text").is("campaign_id", null).not("client_id", "is", null),
    supabase.rpc("fin_expense_rows", args).select("client_id, campaign_id, amount_base:amount_base::text").is("campaign_id", null).not("client_id", "is", null),
  ]);
  if (rev.error || exp.error) throw new Error(`Could not load client-level entries: ${(rev.error ?? exp.error)!.message}`);
  const out = new Map<string, { revenue: Decimal; costs: Decimal }>();
  const slot = (id: string) => out.get(id) ?? out.set(id, { revenue: new Decimal(0), costs: new Decimal(0) }).get(id)!;
  for (const r of (rev.data ?? []) as unknown as { client_id: string; net_base: string }[]) slot(r.client_id).revenue = slot(r.client_id).revenue.plus(r.net_base);
  for (const e of (exp.data ?? []) as unknown as { client_id: string; amount_base: string }[]) slot(e.client_id).costs = slot(e.client_id).costs.plus(e.amount_base);
  return out;
}

/** MUSE billing per client: invoiced in range (issued, not cancelled) and currently outstanding, in base currency. */
export async function getBillingByClient(ctx: SessionContext, f: FinanceFilters) {
  const supabase = await createClient();
  await supabase.rpc("refresh_overdue_invoices", { org: ctx.organization.id });
  let q = supabase.from("invoices")
    .select("client_id, status, issue_date, currency, total_base:total_base::text, balance_due:balance_due::text, exchange_rate:exchange_rate::text")
    .eq("organization_id", ctx.organization.id).not("status", "in", "(draft,cancelled)");
  if (f.client) q = q.eq("client_id", f.client);
  if (f.currency) q = q.eq("currency", f.currency);
  const { data, error } = await q;
  if (error) throw new Error(`Could not load invoices: ${error.message}`);
  const out = new Map<string, { invoiced: Decimal; outstanding: Decimal; overdue: number }>();
  for (const r of (data ?? []) as { client_id: string; status: string; issue_date: string; total_base: string; balance_due: string; exchange_rate: string }[]) {
    const s = out.get(r.client_id) ?? { invoiced: new Decimal(0), outstanding: new Decimal(0), overdue: 0 };
    if (r.issue_date >= f.range.from && r.issue_date <= f.range.to) s.invoiced = s.invoiced.plus(r.total_base);
    if (["sent", "partially_paid", "overdue"].includes(r.status)) {
      s.outstanding = s.outstanding.plus(new Decimal(r.balance_due).times(r.exchange_rate).toDecimalPlaces(2));
    }
    if (r.status === "overdue") s.overdue += 1;
    out.set(r.client_id, s);
  }
  return out;
}
