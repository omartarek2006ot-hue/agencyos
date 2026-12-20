import "server-only";
import Decimal from "decimal.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret } from "./crypto";
import { connectorFor } from "./index";
import { PlatformError, type ConnectResult, type DailyMetrics, type Platform, type TokenSet } from "./types";

/**
 * Sync engine. Runs on the server with the service role, always after the
 * caller has checked the user's permission (or from the authenticated
 * scheduler). Every run is recorded in ad_sync_runs with its log lines.
 */
type Admin = SupabaseClient;

const RETRY_MINUTES = [5, 30, 120];
export const MAX_SYNC_DAYS = 400;

export class SyncBusyError extends Error {
  constructor() {
    super("A sync for this account is already running. Try again in a minute.");
    this.name = "SyncBusyError";
  }
}

type ConnectionRow = {
  id: string; organization_id: string; platform: Platform; status: string; token_expires_at: string | null;
};
type AccountRow = {
  id: string; organization_id: string; connection_id: string; platform: Platform; external_account_id: string;
  name: string; currency: string | null; parent_account_id: string | null; is_selected: boolean; client_id: string | null;
};
type RunRow = { id: string; organization_id: string; attempt: number; max_attempts: number };

const tokenContext = (connectionId: string) => `ad-token:${connectionId}`;

// ---------------------------------------------------------------------------
// Connections and tokens
// ---------------------------------------------------------------------------
export async function saveConnection(input: { orgId: string; userId: string; platform: Platform; result: ConnectResult }): Promise<string> {
  const admin = createAdminClient();
  const { orgId, userId, platform, result } = input;
  const { data: existing } = await admin.from("ad_platform_connections").select("id")
    .eq("organization_id", orgId).eq("platform", platform).eq("external_user_id", result.identity.id).maybeSingle();
  const fields = {
    status: "connected", external_user_name: result.identity.name, scopes: result.scopes,
    token_expires_at: result.connectionExpiresAt, last_error: null, last_error_at: null, last_checked_at: new Date().toISOString(),
    connected_by: userId, connected_at: new Date().toISOString(), disconnected_at: null,
  };
  let id: string;
  if (existing) {
    id = existing.id;
    const { error } = await admin.from("ad_platform_connections").update(fields).eq("id", id);
    if (error) throw new Error(`Could not save the connection: ${error.message}`);
  } else {
    id = crypto.randomUUID();
    const { error } = await admin.from("ad_platform_connections").insert({
      id, organization_id: orgId, platform, external_user_id: result.identity.id, ...fields,
    });
    if (error) throw new Error(`Could not save the connection: ${error.message}`);
  }
  await storeTokens(admin, id, orgId, result.tokens);
  return id;
}

async function storeTokens(admin: Admin, connectionId: string, orgId: string, tokens: TokenSet) {
  const { error } = await admin.from("ad_platform_tokens").upsert({
    connection_id: connectionId, organization_id: orgId,
    token_enc: encryptSecret(JSON.stringify(tokens), tokenContext(connectionId)), updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Could not store the access token: ${error.message}`);
}

/** Decrypts the token set, refreshing an expired access token where the platform allows it. */
async function loadTokens(admin: Admin, conn: ConnectionRow): Promise<TokenSet> {
  if (conn.status !== "connected") {
    throw new PlatformError(conn.status === "revoked" ? "revoked" : "auth", "This connection needs to be reconnected before it can sync.");
  }
  if (conn.token_expires_at && new Date(conn.token_expires_at) <= new Date()) {
    throw new PlatformError("auth", "The access token has expired. Reconnect to resume syncing.");
  }
  const { data, error } = await admin.from("ad_platform_tokens").select("token_enc").eq("connection_id", conn.id).maybeSingle();
  if (error) throw new Error(`Could not read the stored token: ${error.message}`);
  if (!data) throw new PlatformError("auth", "No access token is stored. Reconnect the platform.");
  let tokens: TokenSet;
  try {
    tokens = JSON.parse(decryptSecret(data.token_enc, tokenContext(conn.id))) as TokenSet;
  } catch {
    throw new PlatformError("config", "The stored token could not be decrypted (has INTEGRATIONS_ENCRYPTION_KEY changed?). Reconnect the platform.");
  }
  const connector = connectorFor(conn.platform);
  const expired = tokens.accessExpiresAt && new Date(tokens.accessExpiresAt).getTime() - Date.now() < 120_000;
  if (expired && connector.refresh) {
    tokens = await connector.refresh(tokens);
    await storeTokens(admin, conn.id, conn.organization_id, tokens);
  }
  return tokens;
}

export async function markConnectionError(admin: Admin, connectionId: string, err: PlatformError) {
  const status = err.kind === "revoked" ? "revoked" : err.kind === "auth" ? "expired" : err.kind === "permission" || err.kind === "config" ? "error" : null;
  const patch: Record<string, unknown> = { last_error: err.message.slice(0, 1000), last_error_at: new Date().toISOString() };
  if (status) patch.status = status;
  await admin.from("ad_platform_connections").update(patch).eq("id", connectionId).neq("status", "disconnected");
}

export async function disconnect(connectionId: string) {
  const admin = createAdminClient();
  await admin.from("ad_platform_tokens").delete().eq("connection_id", connectionId);
  const { error } = await admin.from("ad_platform_connections")
    .update({ status: "disconnected", disconnected_at: new Date().toISOString() }).eq("id", connectionId);
  if (error) throw new Error(error.message);
  await admin.from("ad_accounts").update({ is_selected: false }).eq("connection_id", connectionId);
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------
type RunInput = {
  orgId: string; connectionId: string; accountId: string | null; kind: "accounts" | "campaigns" | "performance";
  trigger: "manual" | "schedule" | "retry" | "backfill"; from?: string | null; to?: string | null;
  actorId?: string | null; attempt?: number; retryOf?: string | null;
};
type RunOutcome = { status?: "succeeded" | "partial" | "skipped"; inserted?: number; updated?: number; unchanged?: number; skipped?: number; message?: string };
export type RunSummary = { runId: string; status: string; message: string; inserted: number; updated: number; unchanged: number; skipped: number };

async function withRun(admin: Admin, input: RunInput, fn: (run: RunRow, log: (level: "info" | "warning" | "error", message: string, detail?: unknown) => Promise<void>) => Promise<RunOutcome>): Promise<RunSummary> {
  const { data: run, error } = await admin.from("ad_sync_runs").insert({
    organization_id: input.orgId, connection_id: input.connectionId, account_id: input.accountId, kind: input.kind,
    trigger: input.trigger, date_from: input.from ?? null, date_to: input.to ?? null, requested_by: input.actorId ?? null,
    attempt: input.attempt ?? 1, retry_of: input.retryOf ?? null,
  }).select("id, organization_id, attempt, max_attempts").single();
  if (error) {
    if (error.code === "23505") throw new SyncBusyError();
    throw new Error(`Could not start the sync: ${error.message}`);
  }
  const log = async (level: "info" | "warning" | "error", message: string, detail?: unknown) => {
    await admin.from("ad_sync_logs").insert({ organization_id: input.orgId, run_id: run.id, level, message: message.slice(0, 2000), detail: detail ?? null });
  };
  const finish = async (patch: Record<string, unknown>) => {
    await admin.from("ad_sync_runs").update({ ...patch, finished_at: new Date().toISOString() }).eq("id", run.id);
    if (input.accountId && input.kind === "performance") {
      await admin.from("ad_accounts").update({ last_sync_status: patch.status, ...(patch.status !== "failed" ? { last_synced_at: new Date().toISOString() } : {}) })
        .eq("id", input.accountId);
    }
  };
  try {
    const out = await fn(run as RunRow, log);
    const status = out.status ?? "succeeded";
    const summary = {
      inserted: out.inserted ?? 0, updated: out.updated ?? 0, unchanged: out.unchanged ?? 0, skipped: out.skipped ?? 0,
    };
    await finish({ status, rows_inserted: summary.inserted, rows_updated: summary.updated, rows_unchanged: summary.unchanged, rows_skipped: summary.skipped });
    if (out.message) await log(status === "partial" ? "warning" : "info", out.message);
    return { runId: run.id, status, message: out.message ?? "Sync finished.", ...summary };
  } catch (err) {
    const pe = err instanceof PlatformError ? err : null;
    const message = pe ? pe.message : "Unexpected error during sync.";
    if (!pe) console.error("[sync]", err);
    if (pe && (pe.kind === "auth" || pe.kind === "revoked" || pe.kind === "permission" || pe.kind === "config")) {
      await markConnectionError(admin, input.connectionId, pe);
    }
    const attempt = (run as RunRow).attempt;
    const retryable = !!pe?.retryable && input.kind === "performance";
    const canRetry = retryable && attempt < (run as RunRow).max_attempts;
    await finish({
      status: "failed", error_code: pe?.code ?? pe?.kind ?? "unexpected", error_message: message.slice(0, 2000), retryable,
      next_retry_at: canRetry ? new Date(Date.now() + RETRY_MINUTES[Math.min(attempt - 1, RETRY_MINUTES.length - 1)] * 60_000).toISOString() : null,
    });
    await log("error", message, pe ? { kind: pe.kind, code: pe.code } : { error: String(err).slice(0, 500) });
    if (canRetry) await log("info", `Will retry automatically (attempt ${attempt + 1} of ${(run as RunRow).max_attempts}).`);
    return { runId: run.id, status: "failed", message, inserted: 0, updated: 0, unchanged: 0, skipped: 0 };
  }
}

async function getConnection(admin: Admin, id: string): Promise<ConnectionRow> {
  const { data, error } = await admin.from("ad_platform_connections").select("id, organization_id, platform, status, token_expires_at").eq("id", id).single();
  if (error || !data) throw new Error("Connection not found");
  return data as ConnectionRow;
}

async function getAccount(admin: Admin, id: string): Promise<AccountRow> {
  const { data, error } = await admin.from("ad_accounts")
    .select("id, organization_id, connection_id, platform, external_account_id, name, currency, parent_account_id, is_selected, client_id")
    .eq("id", id).single();
  if (error || !data) throw new Error("Ad account not found");
  return data as AccountRow;
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
export async function discoverAccounts(connectionId: string, trigger: RunInput["trigger"], actorId: string | null): Promise<RunSummary> {
  const admin = createAdminClient();
  const conn = await getConnection(admin, connectionId);
  return withRun(admin, { orgId: conn.organization_id, connectionId, accountId: null, kind: "accounts", trigger, actorId }, async (_run, log) => {
    const tokens = await loadTokens(admin, conn);
    const accounts = await connectorFor(conn.platform).listAccounts(tokens);
    let inserted = 0, updated = 0;
    for (const a of accounts) {
      const { data: existing } = await admin.from("ad_accounts").select("id, connection_id")
        .eq("organization_id", conn.organization_id).eq("platform", conn.platform).eq("external_account_id", a.externalId).maybeSingle();
      const fields = {
        name: a.name.slice(0, 300), currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
        time_zone: a.timeZone?.slice(0, 64) ?? null, account_status: a.status?.slice(0, 60) ?? null, parent_account_id: a.parentId ?? null,
      };
      if (existing) {
        // The same account reached through another login: keep it once, and move it to
        // this connection only if its current connection no longer works.
        let move = false;
        if (existing.connection_id !== connectionId) {
          const { data: other } = await admin.from("ad_platform_connections").select("status").eq("id", existing.connection_id).single();
          move = other?.status !== "connected";
          if (!move) await log("info", `${a.name} is already synced through another connection; it was not duplicated.`);
        }
        await admin.from("ad_accounts").update({ ...fields, ...(move ? { connection_id: connectionId } : {}) }).eq("id", existing.id);
        updated++;
      } else {
        const { error } = await admin.from("ad_accounts").insert({
          organization_id: conn.organization_id, connection_id: connectionId, platform: conn.platform, external_account_id: a.externalId, ...fields,
        });
        if (error) await log("warning", `Could not add account ${a.name}: ${error.message}`);
        else inserted++;
      }
    }
    await admin.from("ad_platform_connections").update({ last_checked_at: new Date().toISOString() }).eq("id", connectionId);
    return { inserted, updated, message: `${accounts.length} ad account${accounts.length === 1 ? "" : "s"} found (${inserted} new).` };
  });
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------
export async function syncCampaigns(accountId: string, trigger: RunInput["trigger"], actorId: string | null): Promise<RunSummary> {
  const admin = createAdminClient();
  const account = await getAccount(admin, accountId);
  const conn = await getConnection(admin, account.connection_id);
  return withRun(admin, { orgId: account.organization_id, connectionId: conn.id, accountId, kind: "campaigns", trigger, actorId }, async () => {
    const tokens = await loadTokens(admin, conn);
    const campaigns = await connectorFor(account.platform).listCampaigns(tokens, {
      externalId: account.external_account_id, currency: account.currency, parentId: account.parent_account_id,
    });
    const { data: existing } = await admin.from("ad_external_campaigns").select("external_campaign_id").eq("account_id", accountId);
    const known = new Set((existing ?? []).map((r) => r.external_campaign_id as string));
    const now = new Date().toISOString();
    const rows = campaigns.map((c) => ({
      organization_id: account.organization_id, account_id: accountId, platform: account.platform,
      external_campaign_id: c.externalId.slice(0, 120), name: c.name.slice(0, 400), status: c.status?.slice(0, 60) ?? null,
      objective: c.objective?.slice(0, 80) ?? null, last_seen_at: now,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("ad_external_campaigns").upsert(rows.slice(i, i + 500), { onConflict: "account_id,external_campaign_id" });
      if (error) throw new Error(`Could not save campaigns: ${error.message}`);
    }
    const added = rows.filter((r) => !known.has(r.external_campaign_id)).length;
    return { inserted: added, updated: rows.length - added, message: `${rows.length} campaign${rows.length === 1 ? "" : "s"} on the platform (${added} new). Map them to AgencyOS campaigns to import their results.` };
  });
}

// ---------------------------------------------------------------------------
// Daily performance
// ---------------------------------------------------------------------------
const dec4 = (v: string | null) => (v === null ? null : new Decimal(v).toDecimalPlaces(4).toString());
const dec2 = (v: string | null) => (v === null ? null : new Decimal(v).toDecimalPlaces(2).toString());

const COMPARED = ["impressions", "reach", "clicks", "conversions", "reported_spend", "reported_conversion_value", "reported_roas", "reported_cpc", "reported_cpm", "reported_ctr"] as const;
function same(a: unknown, b: unknown) {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  return new Decimal(String(a)).eq(new Decimal(String(b)));
}

export async function syncPerformance(accountId: string, opts: {
  from: string; to: string; trigger: RunInput["trigger"]; actorId: string | null; attempt?: number; retryOf?: string | null;
}): Promise<RunSummary> {
  const admin = createAdminClient();
  const account = await getAccount(admin, accountId);
  const conn = await getConnection(admin, account.connection_id);
  return withRun(admin, {
    orgId: account.organization_id, connectionId: conn.id, accountId, kind: "performance", trigger: opts.trigger,
    from: opts.from, to: opts.to, actorId: opts.actorId, attempt: opts.attempt, retryOf: opts.retryOf,
  }, async (run, log) => {
    const { data: maps } = await admin.from("ad_campaign_mappings")
      .select("campaign_id, project:projects(client_id), ext:ad_external_campaigns!inner(external_campaign_id, account_id)")
      .eq("ext.account_id", accountId);
    const mapping = new Map<string, { campaignId: string; clientId: string }>();
    for (const m of (maps ?? []) as unknown as { campaign_id: string; project: { client_id: string }; ext: { external_campaign_id: string } }[]) {
      mapping.set(m.ext.external_campaign_id, { campaignId: m.campaign_id, clientId: m.project.client_id });
    }
    if (mapping.size === 0) return { status: "skipped", message: "No campaigns of this account are mapped yet, so there was nothing to import." };
    if (!account.currency) throw new PlatformError("invalid", "The platform did not report this account's currency.");
    const { data: cur } = await admin.from("currencies").select("code").eq("code", account.currency).maybeSingle();
    if (!cur) throw new PlatformError("config", `The account's currency (${account.currency}) is not set up in AgencyOS.`);

    const tokens = await loadTokens(admin, conn);
    const rows = await connectorFor(account.platform).dailyPerformance(tokens,
      { externalId: account.external_account_id, currency: account.currency, parentId: account.parent_account_id },
      [...mapping.keys()], opts.from, opts.to);

    // Duplicate detection inside the response (same campaign and day twice).
    const byKey = new Map<string, DailyMetrics>();
    let duplicates = 0;
    for (const r of rows) {
      const key = `${r.externalCampaignId}|${r.date}`;
      if (byKey.has(key)) duplicates++;
      byKey.set(key, r);
    }
    if (duplicates) await log("warning", `The platform returned ${duplicates} duplicate campaign-day row(s); each day was stored once.`);

    const { data: existingRows } = await admin.from("ad_performance_daily")
      .select("id, external_campaign_id, performance_date, campaign_id, impressions, reach, clicks, conversions, reported_spend, reported_conversion_value, reported_roas, reported_cpc, reported_cpm, reported_ctr")
      .eq("organization_id", account.organization_id).eq("platform", account.platform).eq("source", "api")
      .in("external_campaign_id", [...mapping.keys()]).gte("performance_date", opts.from).lte("performance_date", opts.to);
    const existing = new Map((existingRows ?? []).map((e) => [`${e.campaign_id}|${e.external_campaign_id}|${e.performance_date}`, e]));

    let inserted = 0, updated = 0, unchanged = 0, skipped = 0, failed = 0;
    const toInsert: Record<string, unknown>[] = [];
    for (const r of byKey.values()) {
      const target = mapping.get(r.externalCampaignId);
      if (!target) { skipped++; continue; }
      const values = {
        impressions: r.impressions, reach: r.reach, clicks: r.clicks, conversions: dec2(r.conversions),
        reported_spend: dec2(r.spend) ?? "0", reported_conversion_value: dec2(r.conversionValue), reported_roas: dec4(r.roas),
        reported_cpc: dec4(r.cpc), reported_cpm: dec4(r.cpm), reported_ctr: dec4(r.ctr),
      };
      const prev = existing.get(`${target.campaignId}|${r.externalCampaignId}|${r.date}`);
      if (prev) {
        if (COMPARED.every((k) => same(prev[k], values[k]))) { unchanged++; continue; }
        // Platforms restate recent days; the previous values stay in the financial audit log.
        const { error } = await admin.from("ad_performance_daily").update({ ...values, raw_metrics: r.raw, sync_run_id: run.id, account_id: accountId }).eq("id", prev.id);
        if (error) { failed++; await log("warning", `${r.date} · campaign ${r.externalCampaignId}: ${error.message}`); } else updated++;
        continue;
      }
      toInsert.push({
        organization_id: account.organization_id, campaign_id: target.campaignId, client_id: target.clientId, platform: account.platform,
        performance_date: r.date, source: "api", external_campaign_id: r.externalCampaignId, currency: account.currency, exchange_rate: 1,
        leads: 0, account_id: accountId, sync_run_id: run.id, raw_metrics: r.raw, ...values,
      });
    }
    for (let i = 0; i < toInsert.length; i += 500) {
      const batch = toInsert.slice(i, i + 500);
      const { error } = await admin.from("ad_performance_daily").insert(batch);
      if (!error) { inserted += batch.length; continue; }
      // Fall back to one row at a time so one bad day does not drop the rest.
      for (const row of batch) {
        const { error: e } = await admin.from("ad_performance_daily").insert(row);
        if (e) { failed++; await log("warning", `${row.performance_date} · campaign ${row.external_campaign_id}: ${e.message}`); } else inserted++;
      }
    }
    skipped += failed;
    const parts = [`${inserted} new`, `${updated} updated`, `${unchanged} unchanged`];
    if (skipped) parts.push(`${skipped} skipped`);
    return {
      status: failed ? "partial" : "succeeded", inserted, updated, unchanged, skipped,
      message: `${byKey.size} campaign-day row${byKey.size === 1 ? "" : "s"} received for ${opts.from} – ${opts.to}: ${parts.join(", ")}.`,
    };
  });
}

/** ISO date `days` before `date` (YYYY-MM-DD). */
export function shiftDate(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}
