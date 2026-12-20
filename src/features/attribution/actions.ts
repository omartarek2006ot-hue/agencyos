"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { attributionSettingsSchema, type AttributionSettingsInput } from "./schema";

export async function saveAttributionSettings(input: AttributionSettingsInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const v = attributionSettingsSchema.parse(input);
    const supabase = await createClient();
    const row = {
      model: v.model, click_window_days: Number(v.clickWindowDays), view_window_days: Number(v.viewWindowDays),
      position_first_pct: v.positionFirstPct, position_last_pct: v.positionLastPct, notes: v.notes ?? null,
    };
    let q = supabase.from("attribution_settings").select("id").eq("organization_id", ctx.organization.id);
    q = v.clientId ? q.eq("client_id", v.clientId) : q.is("client_id", null);
    const { data: existing } = await q.maybeSingle();
    const { error } = existing
      ? await supabase.from("attribution_settings").update(row).eq("id", existing.id)
      : await supabase.from("attribution_settings").insert({ ...row, organization_id: ctx.organization.id, client_id: v.clientId ?? null });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/finance/integrations");
    return { ok: true, data: undefined, message: v.clientId ? "Attribution settings saved for this client" : "Default attribution settings saved" };
  });
}

/** Removes a client's own settings so it follows the organization default again. */
export async function resetClientAttribution(clientId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const supabase = await createClient();
    const { error } = await supabase.from("attribution_settings").delete()
      .eq("organization_id", ctx.organization.id).eq("client_id", z.uuid().parse(clientId));
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/finance/integrations");
    return { ok: true, data: undefined, message: "This client now follows the default settings" };
  });
}
