import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import type { AlertKind, Severity } from "./schema";

export type FinancialAlert = {
  id: string; kind: AlertKind; severity: Severity; title: string; message: string; link: string | null; status: "open" | "acknowledged" | "resolved";
  first_detected_at: string; last_detected_at: string; acknowledged_at: string | null; resolved_at: string | null; acknowledged_by_name: string | null;
};

/** Re-checks conditions (opens, refreshes and resolves alerts). Safe to call often: alerts are deduplicated. */
export async function evaluateAlerts(ctx: SessionContext): Promise<void> {
  if (!ctx.permissions.has("finance.read")) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("evaluate_financial_alerts", { p_org: ctx.organization.id });
  if (error) console.error("[alerts] evaluate failed", error.message);
}

export async function getAlerts(ctx: SessionContext, which: "active" | "resolved"): Promise<FinancialAlert[]> {
  const supabase = await createClient();
  let q = supabase.from("financial_alerts")
    .select("id, kind, severity, title, message, link, status, first_detected_at, last_detected_at, acknowledged_at, resolved_at, by:profiles!financial_alerts_acknowledged_by_fkey(full_name)")
    .eq("organization_id", ctx.organization.id);
  q = which === "active" ? q.in("status", ["open", "acknowledged"]) : q.eq("status", "resolved");
  const { data, error } = await q.order(which === "active" ? "last_detected_at" : "resolved_at", { ascending: false }).limit(200);
  if (error) throw new Error(`Could not load alerts: ${error.message}`);
  const rank = { critical: 0, warning: 1, info: 2 } as const;
  return (data ?? []).map(({ by, ...a }) => ({ ...a, acknowledged_by_name: (by as unknown as { full_name: string } | null)?.full_name ?? null }) as FinancialAlert)
    .sort((a, b) => which === "active" ? Number(a.status !== "open") - Number(b.status !== "open") || rank[a.severity] - rank[b.severity] : 0);
}

export async function countOpenAlerts(ctx: SessionContext): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from("financial_alerts").select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organization.id).eq("status", "open");
  return count ?? 0;
}

export type AlertRule = { kind: AlertKind; enabled: boolean; threshold: string; min_amount: string; updated_at: string };
export async function getAlertRules(ctx: SessionContext): Promise<AlertRule[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("financial_alert_rules").select("kind, enabled, threshold, min_amount, updated_at")
    .eq("organization_id", ctx.organization.id);
  if (error) throw new Error(`Could not load alert rules: ${error.message}`);
  return (data ?? []) as AlertRule[];
}

export type DeliverySettings = {
  enabled: boolean; min_severity: Severity; webhook_host: string | null; last_delivery_at: string | null; last_delivery_error: string | null;
};
export async function getDeliverySettings(ctx: SessionContext): Promise<DeliverySettings> {
  const supabase = await createClient();
  const { data } = await supabase.from("alert_delivery_settings")
    .select("enabled, min_severity, webhook_host, last_delivery_at, last_delivery_error").eq("organization_id", ctx.organization.id).maybeSingle();
  return (data as DeliverySettings | null) ?? { enabled: false, min_severity: "warning", webhook_host: null, last_delivery_at: null, last_delivery_error: null };
}
