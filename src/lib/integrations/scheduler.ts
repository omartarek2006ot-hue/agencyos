import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret } from "./crypto";
import { testApiBase } from "./config";
import { discoverAccounts, shiftDate, syncCampaigns, syncPerformance, SyncBusyError } from "./sync";

/**
 * The scheduled job (GET /api/cron/automations, protected by CRON_SECRET).
 * Run it every hour; each step is idempotent:
 *   1. time out stuck runs, 2. run due retries, 3. daily import of the last
 *   three days for selected accounts (catching platform restatements),
 *   4. expire tokens past their date, 5. evaluate financial alerts,
 *   6. due-date notifications, 7. deliver alerts to the webhook.
 */
const DAILY_WINDOW_DAYS = 3;

export type AutomationSummary = {
  organizations: number; retries: number; dailySyncs: number; failedSyncs: number;
  alertsOpened: number; notifications: number; webhooks: number; errors: string[];
};

function orgToday(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export async function runAutomations(): Promise<AutomationSummary> {
  const admin = createAdminClient();
  const summary: AutomationSummary = { organizations: 0, retries: 0, dailySyncs: 0, failedSyncs: 0, alertsOpened: 0, notifications: 0, webhooks: 0, errors: [] };
  const note = (msg: string) => summary.errors.length < 50 && summary.errors.push(msg);

  // 1. Runs stuck for more than 30 minutes (e.g. a crashed process).
  await admin.from("ad_sync_runs").update({
    status: "failed", error_code: "timeout", error_message: "The sync did not finish within 30 minutes.", retryable: true,
    next_retry_at: new Date().toISOString(), finished_at: new Date().toISOString(),
  }).eq("status", "running").lt("started_at", new Date(Date.now() - 30 * 60_000).toISOString());

  // Expired OAuth states.
  await admin.from("ad_oauth_states").delete().lt("expires_at", new Date().toISOString());

  // 4. Tokens past their expiry date.
  await admin.from("ad_platform_connections").update({ status: "expired", last_error: "The access token expired.", last_error_at: new Date().toISOString() })
    .eq("status", "connected").lt("token_expires_at", new Date().toISOString());

  const { data: orgs } = await admin.from("organizations").select("id, timezone");
  for (const org of orgs ?? []) {
    summary.organizations++;
    const today = orgToday(org.timezone || "UTC");

    // 2. Retries that are due.
    const { data: due } = await admin.from("ad_sync_runs").select("id, account_id, date_from, date_to, attempt")
      .eq("organization_id", org.id).eq("status", "failed").eq("kind", "performance")
      .not("next_retry_at", "is", null).lte("next_retry_at", new Date().toISOString()).limit(20);
    for (const run of due ?? []) {
      await admin.from("ad_sync_runs").update({ next_retry_at: null }).eq("id", run.id);
      if (!run.account_id || !run.date_from || !run.date_to) continue;
      try {
        const r = await syncPerformance(run.account_id, {
          from: run.date_from, to: run.date_to, trigger: "retry", actorId: null, attempt: run.attempt + 1, retryOf: run.id,
        });
        summary.retries++;
        if (r.status === "failed") summary.failedSyncs++;
      } catch (err) {
        if (!(err instanceof SyncBusyError)) note(`retry ${run.id}: ${(err as Error).message}`);
      }
    }

    // 3. Daily import for selected accounts on working connections.
    const { data: accounts } = await admin.from("ad_accounts")
      .select("id, connection:ad_platform_connections!inner(status)")
      .eq("organization_id", org.id).eq("is_selected", true).eq("connection.status", "connected");
    for (const account of accounts ?? []) {
      const { data: recent } = await admin.from("ad_sync_runs").select("id").eq("account_id", account.id).eq("kind", "performance")
        .eq("trigger", "schedule").gte("started_at", new Date(Date.now() - 20 * 3_600_000).toISOString()).limit(1);
      if (recent && recent.length) continue;
      try {
        await syncCampaigns(account.id, "schedule", null);
        const r = await syncPerformance(account.id, { from: shiftDate(today, -DAILY_WINDOW_DAYS), to: shiftDate(today, -1), trigger: "schedule", actorId: null });
        summary.dailySyncs++;
        if (r.status === "failed") summary.failedSyncs++;
      } catch (err) {
        if (!(err instanceof SyncBusyError)) note(`daily ${account.id}: ${(err as Error).message}`);
      }
    }

    // 5–6. Alerts and due-date notifications.
    const { data: alerts, error: alertError } = await admin.rpc("evaluate_financial_alerts", { p_org: org.id });
    if (alertError) note(`alerts ${org.id}: ${alertError.message}`);
    else summary.alertsOpened += Number((alerts as { opened?: number })?.opened ?? 0);
    const { data: notified, error: notifyError } = await admin.rpc("run_scheduled_notifications", { p_org: org.id });
    if (notifyError) note(`notifications ${org.id}: ${notifyError.message}`);
    else summary.notifications += Number(notified ?? 0);

    // 7. Webhook delivery.
    try {
      summary.webhooks += await deliverAlerts(org.id);
    } catch (err) {
      note(`webhook ${org.id}: ${(err as Error).message}`);
    }
  }
  return summary;
}

/** Re-discover accounts for every working connection (used after reconnecting). */
export async function refreshAccounts(connectionId: string, actorId: string | null) {
  return discoverAccounts(connectionId, "manual", actorId);
}

// ---------------------------------------------------------------------------
// Alert webhook (Slack-compatible JSON: { text, alerts })
// ---------------------------------------------------------------------------
const SEVERITY_RANK = { info: 0, warning: 1, critical: 2 } as const;
const webhookContext = (orgId: string) => `org-secret:${orgId}:alert_webhook_url`;

/** Rejects URLs that would let the server call internal hosts. */
export function validateWebhookUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: "Enter a full URL starting with https://" };
  }
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(url.hostname);
  if (local && testApiBase()) return { ok: true, url }; // local receiver in the test suite
  if (url.protocol !== "https:") return { ok: false, error: "The webhook must use https://" };
  if (url.username || url.password) return { ok: false, error: "Put credentials in the URL path or query, not before the host." };
  const host = url.hostname.toLowerCase();
  if (local || host.endsWith(".local") || host.endsWith(".internal") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[")) {
    return { ok: false, error: "Use a public host name (not an IP address or an internal host)." };
  }
  return { ok: true, url };
}

export async function saveWebhook(orgId: string, userId: string, input: { url?: string | null; enabled: boolean; minSeverity: "info" | "warning" | "critical" }) {
  const admin = createAdminClient();
  let host: string | null | undefined;
  if (input.url) {
    const v = validateWebhookUrl(input.url);
    if (!v.ok) throw new Error(v.error);
    host = v.url.host;
    const { error } = await admin.from("org_secrets").upsert({
      organization_id: orgId, name: "alert_webhook_url", value_enc: encryptSecret(v.url.toString(), webhookContext(orgId)), updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
  } else if (input.url === null) {
    await admin.from("org_secrets").delete().eq("organization_id", orgId).eq("name", "alert_webhook_url");
    host = null;
  }
  const { data: current } = await admin.from("alert_delivery_settings").select("webhook_host").eq("organization_id", orgId).maybeSingle();
  const finalHost = host === undefined ? current?.webhook_host ?? null : host;
  const { error } = await admin.from("alert_delivery_settings").upsert({
    organization_id: orgId, enabled: input.enabled && !!finalHost, min_severity: input.minSeverity,
    webhook_host: finalHost, updated_by: userId, updated_at: new Date().toISOString(),
    ...(host !== undefined ? { last_delivery_error: null } : {}),
  });
  if (error) throw new Error(error.message);
}

export async function deliverAlerts(orgId: string, opts: { test?: boolean } = {}): Promise<number> {
  const admin = createAdminClient();
  const { data: settings } = await admin.from("alert_delivery_settings").select("*").eq("organization_id", orgId).maybeSingle();
  if (!settings?.webhook_host || (!settings.enabled && !opts.test)) return 0;
  const { data: secret } = await admin.from("org_secrets").select("value_enc").eq("organization_id", orgId).eq("name", "alert_webhook_url").maybeSingle();
  if (!secret) return 0;
  const url = decryptSecret(secret.value_enc, webhookContext(orgId));
  const v = validateWebhookUrl(url);
  if (!v.ok) throw new Error(v.error);

  let alerts: { id: string; severity: keyof typeof SEVERITY_RANK; title: string; message: string; link: string | null; kind: string }[] = [];
  if (!opts.test) {
    const { data } = await admin.from("financial_alerts").select("id, severity, title, message, link, kind")
      .eq("organization_id", orgId).eq("status", "open").is("delivered_at", null).order("first_detected_at").limit(50);
    alerts = ((data ?? []) as typeof alerts).filter((a) => SEVERITY_RANK[a.severity] >= SEVERITY_RANK[settings.min_severity as keyof typeof SEVERITY_RANK]);
    if (alerts.length === 0) return 0;
  }
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  const text = opts.test
    ? "AgencyOS test message: financial alerts will be delivered here."
    : alerts.map((a) => `[${a.severity.toUpperCase()}] ${a.title}: ${a.message}${a.link && appUrl ? ` ${appUrl}${a.link}` : ""}`).join("\n");
  let error: string | null = null;
  try {
    const res = await fetch(v.url, {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ text, alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, title: a.title, message: a.message, link: a.link })) }),
    });
    if (!res.ok) error = `The webhook answered with HTTP ${res.status}.`;
  } catch (err) {
    error = `The webhook could not be reached (${(err as Error).name}).`;
  }
  await admin.from("alert_delivery_settings").update(
    error ? { last_delivery_error: error } : { last_delivery_error: null, last_delivery_at: new Date().toISOString() },
  ).eq("organization_id", orgId);
  if (error) throw new Error(error);
  if (alerts.length) await admin.from("financial_alerts").update({ delivered_at: new Date().toISOString() }).in("id", alerts.map((a) => a.id));
  return opts.test ? 1 : alerts.length;
}
