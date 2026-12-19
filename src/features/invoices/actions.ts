"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { toDbAmount, toDecimal } from "@/lib/money";
import { invoiceSchema, paymentSchema, reasonSchema, type InvoiceInput, type PaymentInput, type ReasonInput } from "./schema";

type Supa = Awaited<ReturnType<typeof createClient>>;

const fail = (error: string, field?: string): { ok: false; error: string; fieldErrors?: Record<string, string[]> } =>
  ({ ok: false, error, fieldErrors: field ? { [field]: [error] } : undefined });

function revalidateInvoice(id?: string, clientId?: string | null) {
  for (const p of ["/finance/invoices", "/finance", "/finance/reports", "/dashboard"]) revalidatePath(p);
  if (id) revalidatePath(`/finance/invoices/${id}`);
  if (clientId) {
    revalidatePath(`/clients/${clientId}`);
    revalidatePath(`/finance/clients/${clientId}`);
  }
}

/** Rate to the base currency on a date, or a readable refusal. */
async function rateFor(supabase: Supa, ctx: SessionContext, currency: string, on: string): Promise<string | { error: string }> {
  if (currency === ctx.organization.base_currency) return "1";
  const { data, error } = await supabase.rpc("resolve_exchange_rate", { p_org: ctx.organization.id, p_currency: currency, p_date: on });
  if (error) return { error: dbErrorMessage(error) };
  if (data === null || data === undefined) return { error: `No ${currency} exchange rate on or before ${on}. Add one under Revenue & Expenses → Currency rates.` };
  return String(data);
}

async function checkProject(supabase: Supa, ctx: SessionContext, projectId: string | undefined, clientId: string) {
  if (!projectId) return null;
  const { data } = await supabase.from("projects").select("client_id").eq("id", projectId).eq("organization_id", ctx.organization.id).maybeSingle();
  if (!data) return "Project not found.";
  if (data.client_id !== clientId) return "That project belongs to a different client.";
  return null;
}

function itemRows(ctx: SessionContext, invoiceId: string, items: z.output<typeof invoiceSchema>["items"]) {
  return items.map((it, i) => ({
    organization_id: ctx.organization.id,
    invoice_id: invoiceId,
    description: it.description,
    quantity: toDbAmount(it.quantity, 3),
    unit_price: toDbAmount(it.unitPrice),
    tax_rate: toDbAmount(it.taxRate, 3),
    position: i,
  }));
}

/** Creates a draft (id = null) or rewrites a draft's header and lines. Issued invoices are locked by the database. */
export async function saveInvoice(id: string | null, input: InvoiceInput): Promise<ActionResult<{ id: string }>> {
  return runAction<{ id: string }>(async () => {
    const ctx = await requirePermission("invoices.write");
    const d = invoiceSchema.parse(input);
    const supabase = await createClient();
    const projectError = await checkProject(supabase, ctx, d.projectId, d.clientId);
    if (projectError) return fail(projectError, "projectId");
    const rate = await rateFor(supabase, ctx, d.currency, d.issueDate);
    if (typeof rate !== "string") return fail(rate.error, "currency");
    const discount = toDbAmount(d.discount ?? "0");
    const header = {
      client_id: d.clientId,
      project_id: d.projectId ?? null,
      issue_date: d.issueDate,
      due_date: d.dueDate,
      currency: d.currency,
      exchange_rate: rate,
      discount_amount: discount,
      notes: d.notes ?? null,
      terms: d.terms ?? null,
    };

    if (!id) {
      const { data: inv, error } = await supabase.from("invoices").insert({ ...header, organization_id: ctx.organization.id }).select("id").single();
      if (error) return { ok: false, error: dbErrorMessage(error) };
      const { error: itemsError } = await supabase.from("invoice_items").insert(itemRows(ctx, inv.id, d.items));
      if (itemsError) {
        await supabase.from("invoices").delete().eq("id", inv.id);
        return { ok: false, error: dbErrorMessage(itemsError) };
      }
      revalidateInvoice(inv.id, d.clientId);
      return { ok: true, data: { id: inv.id }, message: "Draft invoice created." };
    }

    const invoiceId = z.uuid().parse(id);
    const { data: current } = await supabase.from("invoices").select("status, client_id")
      .eq("id", invoiceId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!current) return { ok: false, error: "Invoice not found." };
    if (current.status !== "draft") return { ok: false, error: "Only draft invoices can be edited. Cancel and re-issue instead." };
    const { error } = await supabase.from("invoices").update(header).eq("id", invoiceId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    const { error: delError } = await supabase.from("invoice_items").delete().eq("invoice_id", invoiceId);
    if (delError) return { ok: false, error: dbErrorMessage(delError) };
    const { error: insError } = await supabase.from("invoice_items").insert(itemRows(ctx, invoiceId, d.items));
    if (insError) return { ok: false, error: dbErrorMessage(insError) };
    revalidateInvoice(invoiceId, d.clientId);
    if (current.client_id !== d.clientId) revalidateInvoice(undefined, current.client_id);
    return { ok: true, data: { id: invoiceId }, message: "Draft saved." };
  });
}

/** Issues a draft: numbers, totals and the exchange rate are frozen from here on. */
export async function issueInvoice(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("invoices.write");
    const invoiceId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: inv } = await supabase.from("invoices").select("status, client_id, total:total::text, items:invoice_items(id)")
      .eq("id", invoiceId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!inv) return { ok: false, error: "Invoice not found." };
    if (inv.status !== "draft") return { ok: false, error: "This invoice has already been issued." };
    if (!inv.items?.length) return { ok: false, error: "Add at least one line item before issuing." };
    if (toDecimal(inv.total as string).isZero()) return { ok: false, error: "An invoice with a total of zero cannot be issued." };
    const { error } = await supabase.from("invoices").update({ status: "sent" }).eq("id", invoiceId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateInvoice(invoiceId, inv.client_id);
    return { ok: true, data: undefined, message: "Invoice issued. It can no longer be edited." };
  });
}

export async function cancelInvoice(id: string, input: ReasonInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("invoices.write");
    const invoiceId = z.uuid().parse(id);
    const { reason } = reasonSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.from("invoices").update({ status: "cancelled", cancel_reason: reason })
      .eq("id", invoiceId).eq("organization_id", ctx.organization.id).select("client_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Invoice not found." };
    revalidateInvoice(invoiceId, data.client_id);
    return { ok: true, data: undefined, message: "Invoice cancelled. It stays on record." };
  });
}

export async function deleteDraftInvoice(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("invoices.write");
    const invoiceId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data, error } = await supabase.from("invoices").delete().eq("id", invoiceId).eq("organization_id", ctx.organization.id)
      .eq("status", "draft").select("client_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Only draft invoices can be deleted." };
    revalidateInvoice(undefined, data.client_id);
    return { ok: true, data: undefined, message: "Draft deleted." };
  });
}

export async function recordPayment(invoiceId: string, input: PaymentInput): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("invoices.write");
    const id = z.uuid().parse(invoiceId);
    const d = paymentSchema.parse(input);
    const supabase = await createClient();
    const { data: inv } = await supabase.from("invoices").select("currency, client_id, status")
      .eq("id", id).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!inv) return { ok: false, error: "Invoice not found." };
    const rate = await rateFor(supabase, ctx, inv.currency, d.paidAt);
    if (typeof rate !== "string") return { ok: false, error: rate.error };
    const { error } = await supabase.from("payments").insert({
      organization_id: ctx.organization.id,
      invoice_id: id,
      client_id: inv.client_id,
      amount: toDbAmount(d.amount),
      currency: inv.currency,
      exchange_rate: rate,
      paid_at: d.paidAt,
      method: d.method,
      reference: d.reference ?? null,
      notes: d.notes ?? null,
    });
    if (error) return fail(dbErrorMessage(error), error.code === "22023" ? "amount" : undefined);
    revalidateInvoice(id, inv.client_id);
    return { ok: true, data: undefined, message: "Payment recorded." };
  });
}

export async function voidPayment(paymentId: string, input: ReasonInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("invoices.write");
    const id = z.uuid().parse(paymentId);
    const { reason } = reasonSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.from("payments").update({ voided_at: new Date().toISOString(), void_reason: reason })
      .eq("id", id).eq("organization_id", ctx.organization.id).is("voided_at", null).select("invoice_id, client_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Payment not found or already voided." };
    revalidateInvoice(data.invoice_id, data.client_id);
    return { ok: true, data: undefined, message: "Payment voided. The invoice balance has been updated." };
  });
}
