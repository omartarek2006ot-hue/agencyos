"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission, AuthorizationError } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { hasServiceRole } from "@/lib/supabase/admin";
import { hasEncryptionKey } from "@/lib/integrations/crypto";
import { deliverAlerts, saveWebhook } from "@/lib/integrations/scheduler";
import { ruleSchema, webhookSchema, type RuleInput, type WebhookInput } from "./schema";

const revalidate = () => { revalidatePath("/finance/alerts"); revalidatePath("/finance"); };

export async function acknowledgeAlert(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission();
    const supabase = await createClient();
    const { error } = await supabase.rpc("acknowledge_financial_alert", { p_alert: z.uuid().parse(id) });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidate();
    return { ok: true, data: undefined, message: "Alert acknowledged" };
  });
}

export async function recheckAlerts(): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.read");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("evaluate_financial_alerts", { p_org: ctx.organization.id });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidate();
    const r = (data ?? {}) as { opened?: number; resolved?: number };
    return { ok: true, data: undefined, message: `Checked: ${r.opened ?? 0} new, ${r.resolved ?? 0} resolved` };
  });
}

export async function saveAlertRule(input: RuleInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const v = ruleSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.from("financial_alert_rules")
      .update({ enabled: v.enabled, threshold: v.threshold, min_amount: v.minAmount })
      .eq("organization_id", ctx.organization.id).eq("kind", v.kind);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidate();
    return { ok: true, data: undefined, message: "Alert rule saved" };
  });
}

function deliveryReady() {
  if (!hasServiceRole() || !hasEncryptionKey()) {
    throw new AuthorizationError("Alert delivery needs SUPABASE_SERVICE_ROLE_KEY and INTEGRATIONS_ENCRYPTION_KEY on the server.");
  }
}

export async function saveAlertWebhook(input: WebhookInput & { removeUrl?: boolean }): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    const v = webhookSchema.parse(input);
    deliveryReady();
    try {
      await saveWebhook(ctx.organization.id, ctx.user.id, { url: input.removeUrl ? null : v.url, enabled: v.enabled, minSeverity: v.minSeverity });
    } catch (err) {
      return { ok: false, error: err instanceof Error && !/violates|duplicate|relation/.test(err.message) ? err.message : "Could not save the webhook." };
    }
    revalidate();
    return { ok: true, data: undefined, message: input.removeUrl ? "Webhook removed" : "Alert delivery saved" };
  });
}

export async function sendTestAlert(): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("finance.write");
    deliveryReady();
    try {
      const n = await deliverAlerts(ctx.organization.id, { test: true });
      if (!n) return { ok: false, error: "Save a webhook URL first." };
    } catch (err) {
      revalidate();
      return { ok: false, error: err instanceof Error ? err.message : "The test message could not be sent." };
    }
    revalidate();
    return { ok: true, data: undefined, message: "Test message delivered" };
  });
}
