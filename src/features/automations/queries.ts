import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hasServiceRole } from "@/lib/supabase/admin";
import type { SessionContext } from "@/lib/auth/context";
import { hasEncryptionKey } from "@/lib/integrations/crypto";
import { missingConfig, redirectUri } from "@/lib/integrations/config";
import { PLATFORMS, type Platform } from "@/lib/integrations/types";

export type SetupStatus = {
  encryptionKey: boolean;
  serviceRole: boolean;
  cronSecret: boolean;
  platforms: { platform: Platform; missing: string[]; redirectUri: string }[];
};

/** What is configured on the server (names of missing variables only, never values). */
export function getSetupStatus(): SetupStatus {
  return {
    encryptionKey: hasEncryptionKey(),
    serviceRole: hasServiceRole(),
    cronSecret: (process.env.CRON_SECRET ?? "").length >= 16,
    platforms: PLATFORMS.map((platform) => ({ platform, missing: missingConfig(platform), redirectUri: redirectUri(platform) })),
  };
}

export type Connection = {
  id: string; platform: Platform; status: "connected" | "expired" | "revoked" | "error" | "disconnected";
  external_user_id: string; external_user_name: string | null; scopes: string[]; token_expires_at: string | null;
  last_error: string | null; last_error_at: string | null; last_checked_at: string | null; connected_at: string;
  connected_by_name: string | null;
};

export type AdAccount = {
  id: string; connection_id: string; platform: Platform; external_account_id: string; name: string; currency: string | null;
  time_zone: string | null; account_status: string | null; is_selected: boolean; client_id: string | null; client_name: string | null;
  last_synced_at: string | null; last_sync_status: string | null; campaigns: number; mapped: number;
};

export async function getConnections(ctx: SessionContext): Promise<Connection[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("ad_platform_connections")
    .select("id, platform, status, external_user_id, external_user_name, scopes, token_expires_at, last_error, last_error_at, last_checked_at, connected_at, by:profiles!ad_platform_connections_connected_by_fkey(full_name)")
    .eq("organization_id", ctx.organization.id).order("connected_at", { ascending: false });
  if (error) throw new Error(`Could not load connections: ${error.message}`);
  return (data ?? []).map(({ by, ...c }) => ({ ...c, connected_by_name: (by as unknown as { full_name: string } | null)?.full_name ?? null })) as Connection[];
}

export async function getAdAccounts(ctx: SessionContext): Promise<AdAccount[]> {
  const supabase = await createClient();
  const [{ data, error }, { data: ext }, { data: maps }] = await Promise.all([
    supabase.from("ad_accounts")
      .select("id, connection_id, platform, external_account_id, name, currency, time_zone, account_status, is_selected, client_id, last_synced_at, last_sync_status, client:clients(name)")
      .eq("organization_id", ctx.organization.id).order("platform").order("name"),
    supabase.from("ad_external_campaigns").select("id, account_id").eq("organization_id", ctx.organization.id),
    supabase.from("ad_campaign_mappings").select("external_campaign_id").eq("organization_id", ctx.organization.id),
  ]);
  if (error) throw new Error(`Could not load ad accounts: ${error.message}`);
  const mapped = new Set((maps ?? []).map((m) => m.external_campaign_id as string));
  const counts = new Map<string, { campaigns: number; mapped: number }>();
  for (const e of ext ?? []) {
    const c = counts.get(e.account_id) ?? { campaigns: 0, mapped: 0 };
    c.campaigns++;
    if (mapped.has(e.id)) c.mapped++;
    counts.set(e.account_id, c);
  }
  return (data ?? []).map(({ client, ...a }) => ({
    ...a, client_name: (client as unknown as { name: string } | null)?.name ?? null,
    campaigns: counts.get(a.id)?.campaigns ?? 0, mapped: counts.get(a.id)?.mapped ?? 0,
  })) as AdAccount[];
}

export type ExternalCampaignRow = {
  id: string; account_id: string; platform: Platform; external_campaign_id: string; name: string; status: string | null;
  objective: string | null; last_seen_at: string; mapping_id: string | null; campaign_id: string | null; campaign_name: string | null;
};

export async function getExternalCampaigns(ctx: SessionContext, accountId?: string): Promise<ExternalCampaignRow[]> {
  const supabase = await createClient();
  let q = supabase.from("ad_external_campaigns")
    .select("id, account_id, platform, external_campaign_id, name, status, objective, last_seen_at, mapping:ad_campaign_mappings(id, campaign_id, project:projects(name))")
    .eq("organization_id", ctx.organization.id).order("name").limit(1000);
  if (accountId) q = q.eq("account_id", accountId);
  const { data, error } = await q;
  if (error) throw new Error(`Could not load platform campaigns: ${error.message}`);
  return (data ?? []).map(({ mapping, ...c }) => {
    const m = (Array.isArray(mapping) ? mapping[0] : mapping) as unknown as { id: string; campaign_id: string; project: { name: string } | null } | null;
    return { ...c, mapping_id: m?.id ?? null, campaign_id: m?.campaign_id ?? null, campaign_name: m?.project?.name ?? null } as ExternalCampaignRow;
  });
}

export type SyncRun = {
  id: string; account_id: string | null; connection_id: string; kind: string; trigger: string; date_from: string | null; date_to: string | null;
  status: string; attempt: number; max_attempts: number; next_retry_at: string | null; rows_inserted: number; rows_updated: number;
  rows_unchanged: number; rows_skipped: number; error_message: string | null; started_at: string; finished_at: string | null;
  account_name: string | null; platform: Platform; requested_by_name: string | null;
  logs: { id: number; level: string; message: string; created_at: string }[];
};

export async function getSyncRuns(ctx: SessionContext, opts: { accountId?: string; limit?: number } = {}): Promise<SyncRun[]> {
  const supabase = await createClient();
  let q = supabase.from("ad_sync_runs")
    .select("id, account_id, connection_id, kind, trigger, date_from, date_to, status, attempt, max_attempts, next_retry_at, rows_inserted, rows_updated, rows_unchanged, rows_skipped, error_message, started_at, finished_at, account:ad_accounts(name), connection:ad_platform_connections(platform), by:profiles!ad_sync_runs_requested_by_fkey(full_name), logs:ad_sync_logs(id, level, message, created_at)")
    .eq("organization_id", ctx.organization.id).order("started_at", { ascending: false }).limit(opts.limit ?? 50);
  if (opts.accountId) q = q.eq("account_id", opts.accountId);
  const { data, error } = await q;
  if (error) throw new Error(`Could not load sync history: ${error.message}`);
  return (data ?? []).map(({ account, connection, by, logs, ...r }) => ({
    ...r,
    account_name: (account as unknown as { name: string } | null)?.name ?? null,
    platform: (connection as unknown as { platform: Platform }).platform,
    requested_by_name: (by as unknown as { full_name: string } | null)?.full_name ?? null,
    logs: ((logs ?? []) as SyncRun["logs"]).sort((a, b) => a.id - b.id),
  })) as SyncRun[];
}

export type CampaignOption = { id: string; name: string; client_id: string; client_name: string };

export async function getCampaignOptions(ctx: SessionContext): Promise<{ campaigns: CampaignOption[]; clients: { id: string; name: string }[] }> {
  const supabase = await createClient();
  const [{ data: campaigns }, { data: clients }] = await Promise.all([
    supabase.from("projects").select("id, name, client_id, client:clients(name)").eq("organization_id", ctx.organization.id)
      .eq("kind", "campaign").neq("status", "cancelled").order("name"),
    supabase.from("clients").select("id, name").eq("organization_id", ctx.organization.id).neq("status", "archived").order("name"),
  ]);
  return {
    campaigns: (campaigns ?? []).map(({ client, ...c }) => ({ ...c, client_name: (client as unknown as { name: string } | null)?.name ?? "" })),
    clients: clients ?? [],
  };
}
