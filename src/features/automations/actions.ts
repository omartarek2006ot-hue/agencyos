"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission, AuthorizationError, type SessionContext } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { todayInTz, isoDateInTz } from "@/lib/tz";
import { disconnect, discoverAccounts, syncCampaigns, syncPerformance, SyncBusyError, shiftDate, type RunSummary } from "@/lib/integrations/sync";
import { syncRangeSchema, type SyncRangeInput } from "./schema";

const uuid = z.uuid();

function revalidate() {
  revalidatePath("/settings/integrations");
  revalidatePath("/finance/integrations");
}

async function anyOf(...perms: ("finance.write" | "integrations.manage")[]): Promise<SessionContext> {
  const ctx = await requirePermission();
  if (!perms.some((p) => ctx.permissions.has(p))) throw new AuthorizationError();
  return ctx;
}

/** The record must belong to the caller's organization (the engine itself uses the service role). */
async function ownAccount(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("ad_accounts").select("id, is_selected, name").eq("id", uuid.parse(id))
    .eq("organization_id", ctx.organization.id).maybeSingle();
  if (!data) throw new AuthorizationError("Ad account not found.");
  return data;
}

function runResult(run: RunSummary): ActionResult<RunSummary> {
  if (run.status === "failed") return { ok: false, error: run.message };
  return { ok: true, data: run, message: run.message };
}

function busy(err: unknown): ActionResult<never> | null {
  return err instanceof SyncBusyError ? { ok: false, error: err.message } : null;
}

// --- Connections (integrations.manage) --------------------------------------------

export async function refreshConnectionAccounts(connectionId: string): Promise<ActionResult<RunSummary>> {
  return runAction<RunSummary>(async () => {
    const ctx = await requirePermission("integrations.manage");
    const supabase = await createClient();
    const { data } = await supabase.from("ad_platform_connections").select("id, status").eq("id", uuid.parse(connectionId))
      .eq("organization_id", ctx.organization.id).maybeSingle();
    if (!data) return { ok: false, error: "Connection not found." };
    if (data.status !== "connected") return { ok: false, error: "Reconnect this platform first." };
    try {
      const run = await discoverAccounts(data.id, "manual", ctx.user.id);
      revalidate();
      return runResult(run);
    } catch (err) {
      return busy(err) ?? Promise.reject(err);
    }
  });
}

export async function disconnectConnection(connectionId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("integrations.manage");
    const supabase = await createClient();
    const { data } = await supabase.from("ad_platform_connections").select("id").eq("id", uuid.parse(connectionId))
      .eq("organization_id", ctx.organization.id).maybeSingle();
    if (!data) return { ok: false, error: "Connection not found." };
    await disconnect(data.id);
    revalidate();
    return { ok: true, data: undefined, message: "Disconnected. The stored access token was deleted; imported data is kept." };
  });
}

export async function setAccountSelected(accountId: string, selected: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("integrations.manage");
    const account = await ownAccount(ctx, accountId);
    const supabase = await createClient();
    const { error } = await supabase.from("ad_accounts").update({ is_selected: !!selected }).eq("id", account.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidate();
    return { ok: true, data: undefined, message: selected ? `${account.name} will sync daily.` : `${account.name} will no longer sync.` };
  });
}

export async function setAccountClient(accountId: string, clientId: string | null): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("integrations.manage");
    const account = await ownAccount(ctx, accountId);
    const supabase = await createClient();
    const { error } = await supabase.from("ad_accounts").update({ client_id: clientId ? uuid.parse(clientId) : null }).eq("id", account.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidate();
    return { ok: true, data: undefined, message: "Client saved." };
  });
}

// --- Sync (finance.write or integrations.manage) ------------------------------------

export async function syncAccountCampaigns(accountId: string): Promise<ActionResult<RunSummary>> {
  return runAction<RunSummary>(async () => {
    const ctx = await anyOf("finance.write", "integrations.manage");
    const account = await ownAccount(ctx, accountId);
    try {
      const run = await syncCampaigns(account.id, "manual", ctx.user.id);
      revalidate();
      return runResult(run);
    } catch (err) {
      return busy(err) ?? Promise.reject(err);
    }
  });
}

export async function syncAccountPerformance(accountId: string, input: SyncRangeInput): Promise<ActionResult<RunSummary>> {
  return runAction<RunSummary>(async () => {
    const ctx = await anyOf("finance.write", "integrations.manage");
    const account = await ownAccount(ctx, accountId);
    if (!account.is_selected) return { ok: false, error: "Select this account for syncing first (Settings › Integrations)." };
    const range = syncRangeSchema.parse(input);
    const today = isoDateInTz(todayInTz(ctx.organization.timezone), ctx.organization.timezone);
    if (range.to > today) return { ok: false, error: "The range cannot end in the future.", fieldErrors: { to: ["Pick today or earlier"] } };
    const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
    try {
      const run = await syncPerformance(account.id, { from: range.from, to: range.to, trigger: days > 31 ? "backfill" : "manual", actorId: ctx.user.id });
      revalidate();
      revalidatePath("/finance", "layout");
      return runResult(run);
    } catch (err) {
      return busy(err) ?? Promise.reject(err);
    }
  });
}

/** "Sync now": the last 7 complete days. */
export async function syncAccountRecent(accountId: string): Promise<ActionResult<RunSummary>> {
  const ctx = await requirePermission().catch(() => null);
  const tz = ctx?.organization.timezone ?? "UTC";
  const today = isoDateInTz(todayInTz(tz), tz);
  return syncAccountPerformance(accountId, { from: shiftDate(today, -7), to: shiftDate(today, -1) });
}

// --- Mapping (finance.write or integrations.manage; enforced again by RLS) ----------

export async function mapCampaign(externalCampaignId: string, campaignId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await anyOf("finance.write", "integrations.manage");
    const supabase = await createClient();
    const { error } = await supabase.from("ad_campaign_mappings").insert({
      organization_id: ctx.organization.id, external_campaign_id: uuid.parse(externalCampaignId), campaign_id: uuid.parse(campaignId),
    });
    if (error) {
      if (error.code === "23505") return { ok: false, error: "This platform campaign is already mapped. Remove that mapping first." };
      return { ok: false, error: dbErrorMessage(error) };
    }
    revalidate();
    return { ok: true, data: undefined, message: "Mapped. Its results will be imported on the next sync." };
  });
}

export async function unmapCampaign(mappingId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await anyOf("finance.write", "integrations.manage");
    const supabase = await createClient();
    const { data, error } = await supabase.from("ad_campaign_mappings").delete().eq("id", uuid.parse(mappingId))
      .eq("organization_id", ctx.organization.id).select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data?.length) return { ok: false, error: "Mapping not found." };
    revalidate();
    revalidatePath("/finance", "layout");
    return { ok: true, data: undefined, message: "Mapping removed, with the platform data imported through it." };
  });
}
