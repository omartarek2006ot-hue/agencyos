"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { toDbAmount } from "@/lib/money";
import { removeStorageObjects, publicAssetUrl, brandAssetPathFromUrl } from "@/lib/storage";
import {
  cleanSocial, clientQuickSchema, clientSchema, clientStatusSchema,
  type ClientInput, type ClientQuickInput, type ClientValues,
} from "./schema";

function toRow(data: ClientValues) {
  return {
    name: data.name,
    industry: data.industry ?? null,
    primary_contact_name: data.primaryContactName ?? null,
    email: data.email ?? null,
    phone: data.phone ?? null,
    status: data.status,
    account_manager_id: data.accountManagerId ?? null,
    start_date: data.startDate ?? null,
    address: data.address ?? null,
    website: data.website ?? null,
    social_accounts: cleanSocial(data.social),
    services: Array.from(new Set(data.services)),
    contract_type: data.contractType ?? null,
    contract_value: data.contractValue ? toDbAmount(data.contractValue) : null,
    contract_currency: data.contractValue ? data.contractCurrency ?? null : null,
    contract_start_date: data.contractStartDate ?? null,
    contract_end_date: data.contractEndDate ?? null,
    notes: data.notes ?? null,
  };
}

function revalidateClients(id?: string) {
  revalidatePath("/clients");
  if (id) revalidatePath(`/clients/${id}`);
  revalidatePath("/dashboard");
}

/** Quick create (dashboard). */
export async function createClientRecord(input: ClientQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const data = clientQuickSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("clients")
      .insert({
        organization_id: ctx.organization.id,
        name: data.name,
        industry: data.industry ?? null,
        primary_contact_name: data.primaryContactName ?? null,
        email: data.email ?? null,
        phone: data.phone ?? null,
        status: data.status,
        account_manager_id: data.accountManagerId ?? null,
        start_date: data.startDate ?? null,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateClients();
    return { ok: true, data: { id: row.id }, message: `Client “${data.name}” created.` };
  });
}

export async function createClientFull(input: ClientInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const data = clientSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("clients")
      .insert({ organization_id: ctx.organization.id, ...toRow(data) })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateClients();
    return { ok: true, data: { id: row.id }, message: `Client “${data.name}” created.` };
  });
}

export async function updateClient(id: string, input: ClientInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const clientId = z.uuid().parse(id);
    const data = clientSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("clients")
      .update(toRow(data))
      .eq("id", clientId)
      .eq("organization_id", ctx.organization.id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Client not found." };
    revalidateClients(clientId);
    return { ok: true, data: { id: clientId }, message: "Client updated." };
  });
}

export async function setClientStatus(input: { id: string; status: string }): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const data = clientStatusSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("clients")
      .update({ status: data.status })
      .eq("id", data.id)
      .eq("organization_id", ctx.organization.id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Client not found." };
    revalidateClients(data.id);
    return { ok: true, data: undefined, message: data.status === "archived" ? "Client archived." : "Client status updated." };
  });
}

export async function deleteClient(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.delete");
    const clientId = z.uuid().parse(id);
    const supabase = await createClient();
    const { count: projectCount } = await supabase
      .from("projects").select("id", { count: "exact", head: true })
      .eq("client_id", clientId).eq("organization_id", ctx.organization.id);
    if (projectCount) {
      return { ok: false, error: `This client has ${projectCount} project${projectCount === 1 ? "" : "s"}. Delete or move them first, or archive the client instead.` };
    }
    const { count: invoiceCount } = await supabase
      .from("invoices").select("id", { count: "exact", head: true })
      .eq("client_id", clientId).eq("organization_id", ctx.organization.id);
    if (invoiceCount) {
      return { ok: false, error: "This client has invoices, which must be kept for your records. Archive the client instead." };
    }
    const [{ data: files }, { data: client }] = await Promise.all([
      supabase.from("attachments").select("storage_path").eq("client_id", clientId),
      supabase.from("clients").select("logo_url").eq("id", clientId).eq("organization_id", ctx.organization.id).maybeSingle(),
    ]);
    const { data: deleted, error } = await supabase
      .from("clients").delete().eq("id", clientId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!deleted) return { ok: false, error: "Client not found." };
    // Files go after the record so a failed delete never leaves rows pointing at missing files.
    await removeStorageObjects(supabase, "attachments", (files ?? []).map((f) => f.storage_path));
    const logoPath = brandAssetPathFromUrl(client?.logo_url);
    if (logoPath) await removeStorageObjects(supabase, "brand-assets", [logoPath]);
    revalidateClients();
    return { ok: true, data: undefined, message: "Client deleted." };
  });
}

/** Stores the logo uploaded by the browser to brand-assets/{org}/logos/{client}/... */
export async function setClientLogo(id: string, path: string | null): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const clientId = z.uuid().parse(id);
    const prefix = `${ctx.organization.id}/logos/${clientId}/`;
    if (path !== null && (!path.startsWith(prefix) || path.includes("..") || path.length > 300)) {
      return { ok: false, error: "Invalid upload." };
    }
    const supabase = await createClient();
    const { data: current } = await supabase
      .from("clients").select("logo_url").eq("id", clientId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!current) return { ok: false, error: "Client not found." };
    const { error } = await supabase
      .from("clients")
      .update({ logo_url: path ? publicAssetUrl(path) : null })
      .eq("id", clientId)
      .eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    const oldPath = brandAssetPathFromUrl(current.logo_url);
    if (oldPath && oldPath !== path) await removeStorageObjects(supabase, "brand-assets", [oldPath]);
    revalidateClients(clientId);
    return { ok: true, data: undefined, message: path ? "Logo updated." : "Logo removed." };
  });
}
