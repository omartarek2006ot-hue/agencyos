import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { ilikeTerm, one, pageParam, pick, rangeFor, uuidParam, PAGE_SIZE, type SearchParams } from "@/lib/list-params";
import { toDecimal } from "@/lib/money";
import { INVOICE_STATUSES } from "./schema";

export function parseInvoiceListParams(params: SearchParams) {
  return {
    q: one(params, "q"),
    status: pick(params, "status", [...INVOICE_STATUSES, "open"] as const),
    client: uuidParam(params, "client"),
    page: pageParam(params),
  };
}

export type InvoiceListRow = {
  id: string; invoice_number: string; status: string; issue_date: string; due_date: string; currency: string;
  total: string; amount_paid: string; balance_due: string; total_base: string;
  client: { id: string; name: string } | null; project: { id: string; name: string } | null;
};

export async function listInvoices(ctx: SessionContext, p: ReturnType<typeof parseInvoiceListParams>) {
  const supabase = await createClient();
  await supabase.rpc("refresh_overdue_invoices", { org: ctx.organization.id });
  let q = supabase.from("invoices")
    .select(`id, invoice_number, status, issue_date, due_date, currency, total:total::text, amount_paid:amount_paid::text,
      balance_due:balance_due::text, total_base:total_base::text, client:clients(id, name), project:projects(id, name)`, { count: "exact" })
    .eq("organization_id", ctx.organization.id);
  if (p.q) q = q.ilike("invoice_number", ilikeTerm(p.q));
  if (p.status === "open") q = q.in("status", ["sent", "partially_paid", "overdue"]);
  else if (p.status) q = q.eq("status", p.status);
  if (p.client) q = q.eq("client_id", p.client);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await q.order("issue_date", { ascending: false }).order("invoice_number", { ascending: false }).range(from, to);
  if (error) throw new Error(`Could not load invoices: ${error.message}`);
  return { rows: (data ?? []) as unknown as InvoiceListRow[], total: count ?? 0, pageSize: PAGE_SIZE };
}

/** Totals by status in the base currency (open = sent, partially paid, overdue). */
export async function invoiceTotals(ctx: SessionContext) {
  const supabase = await createClient();
  const { data } = await supabase.from("invoices")
    .select("status, balance_due:balance_due::text, exchange_rate:exchange_rate::text")
    .eq("organization_id", ctx.organization.id).in("status", ["sent", "partially_paid", "overdue", "draft"]);
  const rows = (data ?? []) as { status: string; balance_due: string; exchange_rate: string }[];
  const sumBase = (st: string[]) => rows.filter((r) => st.includes(r.status))
    .reduce((acc, r) => acc.plus(toDecimal(r.balance_due).times(toDecimal(r.exchange_rate)).toDecimalPlaces(2)), toDecimal(0));
  return {
    outstanding: sumBase(["sent", "partially_paid", "overdue"]).toFixed(2),
    outstandingCount: rows.filter((r) => ["sent", "partially_paid", "overdue"].includes(r.status)).length,
    overdue: sumBase(["overdue"]).toFixed(2),
    overdueCount: rows.filter((r) => r.status === "overdue").length,
    drafts: rows.filter((r) => r.status === "draft").length,
  };
}

export type InvoiceDetail = {
  id: string; invoice_number: string; status: string; issue_date: string; due_date: string; currency: string; exchange_rate: string;
  discount_amount: string; subtotal: string; tax_total: string; total: string; amount_paid: string; balance_due: string; total_base: string;
  notes: string | null; terms: string | null; sent_at: string | null; cancelled_at: string | null; cancel_reason: string | null; created_at: string;
  client: { id: string; name: string; email: string | null; address: string | null } | null;
  project: { id: string; name: string; kind: string } | null;
  items: { id: string; description: string; quantity: string; unit_price: string; tax_rate: string; line_subtotal: string; line_tax: string; position: number }[];
  payments: { id: string; amount: string; currency: string; paid_at: string; method: string; reference: string | null; notes: string | null; voided_at: string | null; void_reason: string | null; exchange_rate: string }[];
};

export async function getInvoice(ctx: SessionContext, id: string): Promise<InvoiceDetail | null> {
  const supabase = await createClient();
  await supabase.rpc("refresh_overdue_invoices", { org: ctx.organization.id });
  const { data } = await supabase.from("invoices")
    .select(`id, invoice_number, status, issue_date, due_date, currency, exchange_rate:exchange_rate::text, discount_amount:discount_amount::text,
      subtotal:subtotal::text, tax_total:tax_total::text, total:total::text, amount_paid:amount_paid::text, balance_due:balance_due::text,
      total_base:total_base::text, notes, terms, sent_at, cancelled_at, cancel_reason, created_at,
      client:clients(id, name, email, address), project:projects(id, name, kind),
      items:invoice_items(id, description, quantity:quantity::text, unit_price:unit_price::text, tax_rate:tax_rate::text,
        line_subtotal:line_subtotal::text, line_tax:line_tax::text, position),
      payments(id, amount:amount::text, currency, paid_at, method, reference, notes, voided_at, void_reason, exchange_rate:exchange_rate::text)`)
    .eq("organization_id", ctx.organization.id).eq("id", id).maybeSingle();
  if (!data) return null;
  const inv = data as unknown as InvoiceDetail;
  inv.items.sort((a, b) => a.position - b.position);
  inv.payments.sort((a, b) => b.paid_at.localeCompare(a.paid_at));
  return inv;
}

export type InvoiceFormOptions = {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; client_id: string; kind: string }[];
  currencies: string[];
  baseCurrency: string;
  today: string;
  profiles: Record<string, { billing_currency: string | null; payment_terms_days: number; default_tax_rate: string }>;
};

export async function getInvoiceFormOptions(ctx: SessionContext, today: string): Promise<InvoiceFormOptions> {
  const supabase = await createClient();
  const [clients, projects, currencies, profiles] = await Promise.all([
    supabase.from("clients").select("id, name").eq("organization_id", ctx.organization.id).neq("status", "archived").order("name"),
    supabase.from("projects").select("id, name, client_id, kind").eq("organization_id", ctx.organization.id).neq("status", "cancelled").order("name"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
    supabase.from("financial_profiles").select("client_id, billing_currency, payment_terms_days, default_tax_rate:default_tax_rate::text")
      .eq("organization_id", ctx.organization.id),
  ]);
  return {
    clients: clients.data ?? [],
    projects: projects.data ?? [],
    currencies: (currencies.data ?? []).map((c) => c.code as string),
    baseCurrency: ctx.organization.base_currency,
    today,
    profiles: Object.fromEntries((profiles.data ?? []).map((p) => [p.client_id, { billing_currency: p.billing_currency, payment_terms_days: p.payment_terms_days, default_tax_rate: p.default_tax_rate as string }])),
  };
}

/** Billing details for the PDF: organization and the client's financial profile. */
export async function getInvoicePrintContext(ctx: SessionContext, clientId: string) {
  const supabase = await createClient();
  const [{ data: org }, { data: profile }] = await Promise.all([
    supabase.from("organizations").select("name, tagline").eq("id", ctx.organization.id).single(),
    supabase.from("financial_profiles").select("billing_email, billing_address, tax_registration_number").eq("client_id", clientId).maybeSingle(),
  ]);
  return { org: org as { name: string; tagline: string | null }, profile: profile as { billing_email: string | null; billing_address: string | null; tax_registration_number: string | null } | null };
}
