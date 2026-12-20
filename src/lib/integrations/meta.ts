import "server-only";
import { endpoints, env } from "./config";
import { dateChunks, decimalOrNull, intOrNull, intOrZero, isIsoDate, requestJson, type Classifier } from "./http";
import { PlatformError, type ApiAccount, type Connector, type DailyMetrics, type ExternalAccount, type ExternalCampaign, type TokenSet } from "./types";

/**
 * Meta Marketing API (Graph API). Long-lived user tokens last about 60 days and
 * cannot be refreshed by the server: the connection must be reconnected
 * before expiry (AgencyOS raises an alert 7 days ahead by default).
 */
const SCOPES = ["ads_read", "business_management"];

type GraphError = { error?: { code?: number; error_subcode?: number; message?: string; type?: string } };
type Paged<T> = { data?: T[]; paging?: { next?: string } };

const classify: Classifier = (status, body) => {
  const err = (body as GraphError | null)?.error;
  if (!err && status < 400) return null;
  const code = err?.code;
  const message = err?.message ? `Meta: ${err.message}` : `Meta answered with HTTP ${status}.`;
  if (code === 190) {
    // 458/460 = permissions removed or password changed; 463/467 = expired or invalid.
    return new PlatformError(err?.error_subcode === 458 || err?.error_subcode === 460 ? "revoked" : "auth", message, "190");
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code !== undefined && code >= 80000 && code <= 80014)) {
    return new PlatformError("rate_limit", message, String(code));
  }
  if (code === 1 || code === 2 || status >= 500) return new PlatformError("transient", message, String(code ?? status));
  if (code === 10 || (code !== undefined && code >= 200 && code < 300)) return new PlatformError("permission", message, String(code));
  return new PlatformError("invalid", message, String(code ?? status));
};

function graphUrl(path: string, params: Record<string, string>, token?: string) {
  const url = new URL(`${endpoints.metaGraph()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (token) url.searchParams.set("access_token", token);
  return url.toString();
}

async function getAll<T>(url: string): Promise<T[]> {
  const host = new URL(url).host;
  const out: T[] = [];
  let next: string | undefined = url;
  for (let page = 0; next && page < 200; page++) {
    const body: Paged<T> = await requestJson<Paged<T>>(next, { classify, allowedHost: host });
    out.push(...(body.data ?? []));
    next = body.paging?.next;
  }
  return out;
}

type Action = { action_type?: string; value?: string };
// Meta reports the same purchase under several action types; use one, in this order.
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];
function pickAction(list: Action[] | undefined): string | null {
  if (!Array.isArray(list)) return null;
  for (const type of PURCHASE_TYPES) {
    const hit = list.find((a) => a.action_type === type);
    if (hit) return decimalOrNull(hit.value);
  }
  return null;
}

type InsightRow = {
  campaign_id?: string; date_start?: string; spend?: string; impressions?: string; reach?: string; clicks?: string;
  cpc?: string; cpm?: string; ctr?: string; actions?: Action[]; action_values?: Action[]; purchase_roas?: Action[];
};

export function normalizeMetaInsight(row: InsightRow): DailyMetrics | null {
  if (!row.campaign_id || !isIsoDate(row.date_start)) return null;
  return {
    externalCampaignId: String(row.campaign_id),
    date: row.date_start,
    spend: decimalOrNull(row.spend) ?? "0",
    impressions: intOrZero(row.impressions),
    reach: intOrNull(row.reach),
    clicks: intOrZero(row.clicks),
    conversions: pickAction(row.actions),
    conversionValue: pickAction(row.action_values),
    cpc: decimalOrNull(row.cpc),
    cpm: decimalOrNull(row.cpm),
    ctr: decimalOrNull(row.ctr), // Meta reports CTR as a percentage already
    roas: pickAction(row.purchase_roas),
    raw: row as Record<string, unknown>,
  };
}

export const meta: Connector = {
  platform: "meta",
  metrics: { reach: true, conversionValue: true, roas: true },
  maxDaysPerRequest: 31,

  authorizeUrl(state, redirectUri) {
    const url = new URL(endpoints.metaDialog());
    url.searchParams.set("client_id", env("META_APP_ID"));
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("response_type", "code");
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const short = await requestJson<{ access_token?: string }>(
      graphUrl("oauth/access_token", { client_id: env("META_APP_ID"), client_secret: env("META_APP_SECRET"), redirect_uri: redirectUri, code }),
      { classify },
    );
    if (!short.access_token) throw new PlatformError("invalid", "Meta did not return an access token.");
    const long = await requestJson<{ access_token?: string; expires_in?: number }>(
      graphUrl("oauth/access_token", {
        grant_type: "fb_exchange_token", client_id: env("META_APP_ID"), client_secret: env("META_APP_SECRET"),
        fb_exchange_token: short.access_token,
      }),
      { classify },
    );
    const token = long.access_token ?? short.access_token;
    const expiresAt = typeof long.expires_in === "number" && long.expires_in > 0
      ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null;
    const me = await requestJson<{ id?: string; name?: string }>(graphUrl("me", { fields: "id,name" }, token), { classify });
    const perms = await requestJson<Paged<{ permission: string; status: string }>>(graphUrl("me/permissions", {}, token), { classify });
    const scopes = (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);
    if (!scopes.includes("ads_read")) {
      throw new PlatformError("permission", "Meta access was granted without the ads_read permission. Connect again and allow it.");
    }
    if (!me.id) throw new PlatformError("invalid", "Meta did not return the user's ID.");
    return {
      tokens: { accessToken: token, accessExpiresAt: expiresAt },
      identity: { id: me.id, name: me.name ?? null },
      scopes,
      connectionExpiresAt: expiresAt,
    };
  },

  async listAccounts(tokens: TokenSet): Promise<ExternalAccount[]> {
    const rows = await getAll<{ id: string; account_id?: string; name?: string; currency?: string; timezone_name?: string; account_status?: number }>(
      graphUrl("me/adaccounts", { fields: "id,account_id,name,currency,timezone_name,account_status", limit: "100" }, tokens.accessToken),
    );
    // account_status: 1 active, 2 disabled, 3 unsettled, 7 pending review, 9 in grace period, 101 closed …
    const statusName: Record<number, string> = { 1: "ACTIVE", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_REVIEW", 9: "IN_GRACE_PERIOD", 101: "CLOSED" };
    return rows.map((r) => ({
      externalId: r.id, // "act_<id>", the form the API expects in paths
      name: r.name || r.id,
      currency: r.currency ?? null,
      timeZone: r.timezone_name ?? null,
      status: r.account_status !== undefined ? (statusName[r.account_status] ?? String(r.account_status)) : null,
    }));
  },

  async listCampaigns(tokens, account: ApiAccount): Promise<ExternalCampaign[]> {
    const rows = await getAll<{ id: string; name?: string; status?: string; objective?: string }>(
      graphUrl(`${account.externalId}/campaigns`, { fields: "id,name,status,objective", limit: "200" }, tokens.accessToken),
    );
    return rows.map((r) => ({ externalId: r.id, name: r.name || r.id, status: r.status ?? null, objective: r.objective ?? null }));
  },

  async dailyPerformance(tokens, account, campaignIds, from, to) {
    const out: DailyMetrics[] = [];
    for (const [since, until] of dateChunks(from, to, this.maxDaysPerRequest)) {
      const rows = await getAll<InsightRow>(graphUrl(`${account.externalId}/insights`, {
        level: "campaign",
        time_increment: "1",
        time_range: JSON.stringify({ since, until }),
        fields: "campaign_id,date_start,spend,impressions,reach,clicks,cpc,cpm,ctr,actions,action_values,purchase_roas",
        filtering: JSON.stringify([{ field: "campaign.id", operator: "IN", value: campaignIds }]),
        limit: "500",
      }, tokens.accessToken));
      for (const row of rows) {
        const m = normalizeMetaInsight(row);
        if (m) out.push(m);
      }
    }
    return out;
  },
};
