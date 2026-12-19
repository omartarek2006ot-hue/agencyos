"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { toDbAmount } from "@/lib/money";
import { RECEIPTS_BUCKET, removeStorageObjects } from "@/lib/storage";
import {
  adjustmentSchema, budgetSchema, expenseSchema, expenseUpdateSchema, performanceSchema, profileSchema, rateSchema,
  revenueClassifySchema, revenueSchema, voidSchema,
  type AdjustmentInput, type BudgetInput, type ExpenseInput, type ExpenseUpdateInput, type PerformanceInput, type ProfileInput,
  type RateInput, type RevenueClassifyInput, type RevenueInput, type VoidInput,
} from "./schema";

function revalidateFinance(extra: string[] = []) {
  for (const p of ["/finance", "/finance/ledger", "/finance/clients", "/finance/campaigns", "/finance/reports", "/dashboard", ...extra]) {
    revalidatePath(p);
  }
}

const count = (v: string | undefined) => (v === undefined ? null : Number(v));

function duplicateMessage(error: { code?: string; message: string }) {
  if (error.code === "23505") return "This order reference is already recorded for this client. Check for a duplicate entry.";
  return dbErrorMessage(error);
}

// --- Revenue ------------------------------------------------------------------------

export async function recordRevenue(input: RevenueInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const d = revenueSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.from("financial_revenues").insert({
      organization_id: ctx.organization.id,
      client_id: d.clientId,
      campaign_id: d.campaignId ?? null,
      revenue_date: d.revenueDate,
      amount: toDbAmount(d.amount),
      refund_amount: toDbAmount(d.refundAmount ?? "0"),
      currency: d.currency,
      source: d.source,
      attribution_status: d.attributionStatus,
      ad_platform: d.adPlatform ?? null,
      order_reference: d.orderReference ?? null,
      orders_count: count(d.ordersCount),
      new_customers: count(d.newCustomers),
      verification_status: d.verificationStatus,
      description: d.description ?? null,
    }).select("id").single();
    if (error) return { ok: false, error: duplicateMessage(error) };
    revalidateFinance([`/finance/clients/${d.clientId}`, ...(d.campaignId ? [`/finance/campaigns/${d.campaignId}`] : [])]);
    return { ok: true, data: { id: data.id }, message: "Revenue recorded." };
  });
}

export async function classifyRevenue(id: string, input: RevenueClassifyInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const revenueId = z.uuid().parse(id);
    const d = revenueClassifySchema.parse(input);
    const supabase = await createClient();
    const { data: row } = await supabase.from("financial_revenues").select("campaign_id")
      .eq("id", revenueId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!row) return { ok: false, error: "Entry not found." };
    if (d.attributionStatus !== "unattributed" && !row.campaign_id) {
      return { ok: false, error: "Only revenue linked to a campaign can be attributed.", fieldErrors: { attributionStatus: ["Link revenue to a campaign to attribute it"] } };
    }
    const { error } = await supabase.from("financial_revenues").update({
      source: d.source,
      attribution_status: d.attributionStatus,
      ad_platform: d.adPlatform ?? null,
      order_reference: d.orderReference ?? null,
      orders_count: count(d.ordersCount),
      new_customers: count(d.newCustomers),
      verification_status: d.verificationStatus,
      description: d.description ?? null,
    }).eq("id", revenueId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: duplicateMessage(error) };
    revalidateFinance();
    return { ok: true, data: undefined, message: "Revenue updated." };
  });
}

// --- Expenses -----------------------------------------------------------------------

/** Receipts are uploaded by the browser (Storage RLS) before the expense is saved. */
function validReceiptPath(ctx: SessionContext, path: string) {
  const parts = path.split("/");
  return parts.length === 4 && parts[0] === ctx.organization.id && parts[1] === "expenses" && !path.includes("..");
}

export async function recordExpense(input: ExpenseInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const d = expenseSchema.parse(input);
    const supabase = await createClient();
    if (d.receiptPath && !validReceiptPath(ctx, d.receiptPath)) return { ok: false, error: "Invalid receipt upload." };
    const { data, error } = await supabase.from("financial_expenses").insert({
      organization_id: ctx.organization.id,
      client_id: d.clientId ?? null,
      campaign_id: d.campaignId ?? null,
      category: d.category,
      expense_date: d.expenseDate,
      amount: toDbAmount(d.amount),
      currency: d.currency,
      description: d.description,
      vendor: d.vendor ?? null,
      paid_by: d.paidBy,
      payment_status: d.paymentStatus,
      payment_method: d.paymentMethod ?? null,
      ad_platform: d.category === "advertising" ? d.adPlatform ?? null : null,
      receipt_path: d.receiptPath ?? null,
      receipt_name: d.receiptPath ? d.receiptName ?? "receipt" : null,
    }).select("id").single();
    if (error) {
      if (d.receiptPath) await removeStorageObjects(supabase, RECEIPTS_BUCKET, [d.receiptPath]);
      return { ok: false, error: dbErrorMessage(error) };
    }
    revalidateFinance([...(d.clientId ? [`/finance/clients/${d.clientId}`] : []), ...(d.campaignId ? [`/finance/campaigns/${d.campaignId}`] : [])]);
    return { ok: true, data: { id: data.id }, message: "Expense recorded." };
  });
}

export async function updateExpense(id: string, input: ExpenseUpdateInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const expenseId = z.uuid().parse(id);
    const d = expenseUpdateSchema.parse(input);
    const supabase = await createClient();
    const { data: row } = await supabase.from("financial_expenses").select("client_id")
      .eq("id", expenseId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!row) return { ok: false, error: "Entry not found." };
    if (!row.client_id && d.paidBy !== "agency") {
      return { ok: false, error: "Internal expenses are paid by MUSE.", fieldErrors: { paidBy: ["Internal expenses are paid by MUSE"] } };
    }
    const { error } = await supabase.from("financial_expenses").update({
      description: d.description,
      vendor: d.vendor ?? null,
      paid_by: d.paidBy,
      payment_status: d.paymentStatus,
      payment_method: d.paymentMethod ?? null,
    }).eq("id", expenseId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateFinance();
    return { ok: true, data: undefined, message: "Expense updated." };
  });
}

export async function attachReceipt(id: string, path: string, name: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const expenseId = z.uuid().parse(id);
    const fileName = z.string().trim().min(1).max(255).parse(name);
    const supabase = await createClient();
    if (!validReceiptPath(ctx, path)) return { ok: false, error: "Invalid receipt upload." };
    const { data: row } = await supabase.from("financial_expenses").select("receipt_path")
      .eq("id", expenseId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!row) {
      await removeStorageObjects(supabase, RECEIPTS_BUCKET, [path]);
      return { ok: false, error: "Entry not found." };
    }
    const { error } = await supabase.from("financial_expenses").update({ receipt_path: path, receipt_name: fileName })
      .eq("id", expenseId).eq("organization_id", ctx.organization.id);
    if (error) {
      await removeStorageObjects(supabase, RECEIPTS_BUCKET, [path]);
      return { ok: false, error: dbErrorMessage(error) };
    }
    // The previous file stays in Storage: receipts are part of the audit trail.
    revalidatePath("/finance/ledger");
    return { ok: true, data: undefined, message: "Receipt attached." };
  });
}

export async function getReceiptUrl(id: string): Promise<ActionResult<{ url: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.read");
    const expenseId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row } = await supabase.from("financial_expenses").select("receipt_path, receipt_name")
      .eq("id", expenseId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!row?.receipt_path) return { ok: false, error: "No receipt attached." };
    const { data, error } = await supabase.storage.from(RECEIPTS_BUCKET).createSignedUrl(row.receipt_path, 60, { download: row.receipt_name ?? "receipt" });
    if (error || !data) return { ok: false, error: "Could not prepare the download. Please try again." };
    return { ok: true, data: { url: data.signedUrl } };
  });
}

// --- Void and adjust (shared) -----------------------------------------------------------

const TABLE = { revenue: "financial_revenues", expense: "financial_expenses" } as const;

export async function voidEntry(kind: "revenue" | "expense", id: string, input: VoidInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const entryId = z.uuid().parse(id);
    const table = TABLE[z.enum(["revenue", "expense"]).parse(kind)];
    const { reason } = voidSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.from(table).update({ voided_at: new Date().toISOString(), void_reason: reason })
      .eq("id", entryId).eq("organization_id", ctx.organization.id).is("voided_at", null).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Entry not found or already voided." };
    revalidateFinance();
    return { ok: true, data: undefined, message: "Entry voided. It stays in the ledger for the audit trail." };
  });
}

export async function addAdjustment(kind: "revenue" | "expense", id: string, input: AdjustmentInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const entryId = z.uuid().parse(id);
    const k = z.enum(["revenue", "expense"]).parse(kind);
    const d = adjustmentSchema.parse(input);
    if (k === "expense" && d.kind === "refund") return { ok: false, error: "Refunds apply to revenue only." };
    const supabase = await createClient();
    const { error } = await supabase.from("financial_adjustments").insert({
      organization_id: ctx.organization.id,
      [k === "revenue" ? "revenue_id" : "expense_id"]: entryId,
      kind: d.kind,
      amount_delta: toDbAmount(d.amount),
      adjustment_date: d.date,
      reason: d.reason,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateFinance();
    return { ok: true, data: undefined, message: d.kind === "refund" ? "Refund recorded." : "Correction recorded." };
  });
}

// --- Currency rates ----------------------------------------------------------------------

export async function saveRate(input: RateInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const d = rateSchema.parse(input);
    if (d.currency === ctx.organization.base_currency) {
      return { ok: false, error: `${d.currency} is the base currency (always 1).`, fieldErrors: { currency: ["Choose another currency"] } };
    }
    const supabase = await createClient();
    const { error } = await supabase.from("currency_rates").insert({
      organization_id: ctx.organization.id,
      currency: d.currency,
      rate_to_base: toDbAmount(d.rate, 8),
      effective_date: d.effectiveDate,
      source: d.source ?? "manual",
      notes: d.notes ?? null,
    });
    if (error) {
      return { ok: false, error: error.code === "23505" ? `A ${d.currency} rate for that date already exists. Delete it first to replace it.` : dbErrorMessage(error) };
    }
    revalidatePath("/finance/ledger");
    return { ok: true, data: undefined, message: "Exchange rate saved." };
  });
}

/** Deleting a rate never changes recorded entries: each keeps the rate frozen when it was saved. */
export async function deleteRate(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const rateId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data, error } = await supabase.from("currency_rates").delete().eq("id", rateId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Rate not found." };
    revalidatePath("/finance/ledger");
    return { ok: true, data: undefined, message: "Exchange rate deleted." };
  });
}

// --- Campaign budgets -------------------------------------------------------------------

export async function saveBudget(campaignId: string, input: BudgetInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const id = z.uuid().parse(campaignId);
    const d = budgetSchema.parse(input);
    const supabase = await createClient();
    const amt = (v: string | undefined) => toDbAmount(v ?? "0");
    const { error } = await supabase.from("campaign_budgets").upsert({
      organization_id: ctx.organization.id,
      campaign_id: id,
      currency: d.currency,
      approved_budget: amt(d.approvedBudget),
      expected_revenue: amt(d.expectedRevenue),
      expected_ad_spend: amt(d.expectedAdSpend),
      expected_production: amt(d.expectedProduction),
      expected_influencer: amt(d.expectedInfluencer),
      expected_agency_fees: amt(d.expectedAgencyFees),
      expected_other: amt(d.expectedOther),
      notes: d.notes ?? null,
    }, { onConflict: "campaign_id" });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateFinance([`/finance/campaigns/${id}`]);
    return { ok: true, data: undefined, message: "Campaign budget saved." };
  });
}

// --- Ad performance (platform-reported, manual entry) -------------------------------------------

export async function savePerformance(campaignId: string, id: string | null, input: PerformanceInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const cid = z.uuid().parse(campaignId);
    const d = performanceSchema.parse(input);
    const supabase = await createClient();
    const row = {
      platform: d.platform,
      performance_date: d.date,
      external_campaign_id: d.externalCampaignId ?? null,
      impressions: d.impressions,
      reach: d.reach ?? null,
      clicks: d.clicks,
      conversions: toDbAmount(d.conversions),
      leads: Number(d.leads),
      reported_spend: toDbAmount(d.reportedSpend),
      reported_conversion_value: d.reportedConversionValue ? toDbAmount(d.reportedConversionValue) : null,
      reported_roas: d.reportedRoas ? toDbAmount(d.reportedRoas, 4) : null,
      currency: d.currency,
      notes: d.notes ?? null,
    };
    const res = id
      ? await supabase.from("ad_performance_daily").update(row).eq("id", z.uuid().parse(id)).eq("organization_id", ctx.organization.id).eq("campaign_id", cid).select("id").maybeSingle()
      : await supabase.from("ad_performance_daily").insert({ ...row, organization_id: ctx.organization.id, campaign_id: cid, source: "manual" }).select("id").maybeSingle();
    if (res.error) {
      return { ok: false, error: res.error.code === "23505" ? "There is already a row for this platform and date. Edit that row instead." : dbErrorMessage(res.error) };
    }
    if (!res.data) return { ok: false, error: "Row not found." };
    revalidatePath(`/finance/campaigns/${cid}`);
    return { ok: true, data: undefined, message: "Performance data saved." };
  });
}

export async function deletePerformance(campaignId: string, id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const cid = z.uuid().parse(campaignId);
    const supabase = await createClient();
    const { data, error } = await supabase.from("ad_performance_daily").delete().eq("id", z.uuid().parse(id))
      .eq("organization_id", ctx.organization.id).eq("campaign_id", cid).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Row not found." };
    revalidatePath(`/finance/campaigns/${cid}`);
    return { ok: true, data: undefined, message: "Performance row deleted." };
  });
}

// --- Client financial profile -------------------------------------------------------------------

export async function saveFinancialProfile(clientId: string, input: ProfileInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const id = z.uuid().parse(clientId);
    const d = profileSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.from("financial_profiles").upsert({
      organization_id: ctx.organization.id,
      client_id: id,
      billing_currency: d.billingCurrency ?? null,
      payment_terms_days: Number(d.paymentTermsDays),
      default_tax_rate: toDbAmount(d.defaultTaxRate, 3),
      tax_registration_number: d.taxRegistrationNumber ?? null,
      billing_email: d.billingEmail ?? null,
      billing_address: d.billingAddress ?? null,
      notes: d.notes ?? null,
    }, { onConflict: "client_id" });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath(`/finance/clients/${id}`);
    return { ok: true, data: undefined, message: "Billing profile saved." };
  });
}

export async function loadEntryHistory(kind: "revenue" | "expense", id: string): Promise<ActionResult<import("./queries").EntryHistory>> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.read");
    const { getEntryHistory } = await import("./queries");
    const data = await getEntryHistory(ctx, z.enum(["revenue", "expense"]).parse(kind), z.uuid().parse(id));
    return { ok: true, data };
  });
}
