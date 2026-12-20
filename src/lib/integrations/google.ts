import "server-only";
import Decimal from "decimal.js";
import { endpoints, env } from "./config";
import { dateChunks, decimalOrNull, intOrZero, isIsoDate, requestJson, type Classifier } from "./http";
import { PlatformError, type ApiAccount, type Connector, type DailyMetrics, type ExternalAccount, type TokenSet } from "./types";

/**
 * Google Ads API (REST). Access tokens last an hour and are refreshed with the
 * stored refresh token. Requests need the developer token and, when access
 * goes through a manager account, its ID as login-customer-id.
 */
const SCOPES = ["https://www.googleapis.com/auth/adwords", "openid", "email"];

type GoogleError = { error?: { code?: number; status?: string; message?: string } | string; error_description?: string };

const classify: Classifier = (status, body) => {
  if (status < 400) return null;
  const b = body as GoogleError | null;
  if (typeof b?.error === "string") {
    // OAuth token endpoint
    if (b.error === "invalid_grant") return new PlatformError("revoked", "Google: access was revoked or has expired. Reconnect Google Ads.", "invalid_grant");
    return new PlatformError(status >= 500 ? "transient" : "invalid", `Google: ${b.error_description || b.error}`, b.error);
  }
  const e = b?.error;
  const message = e?.message ? `Google Ads: ${e.message}` : `Google Ads answered with HTTP ${status}.`;
  if (status === 401 || e?.status === "UNAUTHENTICATED") return new PlatformError("auth", message, "UNAUTHENTICATED");
  if (status === 429 || e?.status === "RESOURCE_EXHAUSTED") return new PlatformError("rate_limit", message, "RESOURCE_EXHAUSTED");
  if (status === 403 || e?.status === "PERMISSION_DENIED") return new PlatformError("permission", message, "PERMISSION_DENIED");
  if (status >= 500) return new PlatformError("transient", message, e?.status ?? String(status));
  return new PlatformError("invalid", message, e?.status ?? String(status));
};

function headers(tokens: TokenSet, loginCustomerId?: string | null): Record<string, string> {
  const h: Record<string, string> = {
    authorization: `Bearer ${tokens.accessToken}`,
    "developer-token": env("GOOGLE_ADS_DEVELOPER_TOKEN"),
    "content-type": "application/json",
  };
  const login = loginCustomerId || process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
  if (login) h["login-customer-id"] = login.replace(/-/g, "");
  return h;
}

async function search<T>(tokens: TokenSet, customerId: string, query: string, loginCustomerId?: string | null): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 500; page++) {
    const body = await requestJson<{ results?: T[]; nextPageToken?: string }>(
      `${endpoints.googleAds()}/customers/${customerId}/googleAds:search`,
      { method: "POST", headers: headers(tokens, loginCustomerId), body: JSON.stringify(pageToken ? { query, pageToken } : { query }), classify },
    );
    out.push(...(body.results ?? []));
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

const micros = (v: unknown): string | null => {
  const d = decimalOrNull(v);
  return d === null ? null : new Decimal(d).div(1_000_000).toDecimalPlaces(4).toString();
};

type GRow = {
  campaign?: { id?: string };
  segments?: { date?: string };
  metrics?: {
    costMicros?: string; impressions?: string; clicks?: string; conversions?: number | string;
    conversionsValue?: number | string; averageCpc?: number | string; averageCpm?: number | string; ctr?: number | string;
  };
};

export function normalizeGoogleRow(row: GRow): DailyMetrics | null {
  const id = row.campaign?.id;
  const date = row.segments?.date;
  if (!id || !isIsoDate(date)) return null;
  const m = row.metrics ?? {};
  const ctr = decimalOrNull(m.ctr);
  return {
    externalCampaignId: String(id),
    date,
    spend: micros(m.costMicros) ?? "0",
    impressions: intOrZero(m.impressions),
    reach: null, // not available per campaign and day
    clicks: intOrZero(m.clicks),
    conversions: decimalOrNull(m.conversions),
    conversionValue: decimalOrNull(m.conversionsValue),
    cpc: micros(m.averageCpc),
    cpm: micros(m.averageCpm),
    ctr: ctr === null ? null : new Decimal(ctr).times(100).toDecimalPlaces(4).toString(), // ratio -> percent
    roas: null, // Google Ads reports no ROAS metric; AgencyOS does not invent one
    raw: row as Record<string, unknown>,
  };
}

const digits = (id: string) => /^\d{1,20}$/.test(id);

export const google: Connector = {
  platform: "google",
  metrics: { reach: false, conversionValue: true, roas: false },
  maxDaysPerRequest: 90,

  authorizeUrl(state, redirectUri) {
    const url = new URL(endpoints.googleAuthorize());
    url.searchParams.set("client_id", env("GOOGLE_ADS_CLIENT_ID"));
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", state);
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const body = new URLSearchParams({
      code, client_id: env("GOOGLE_ADS_CLIENT_ID"), client_secret: env("GOOGLE_ADS_CLIENT_SECRET"),
      redirect_uri: redirectUri, grant_type: "authorization_code",
    });
    const t = await requestJson<{ access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }>(
      endpoints.googleToken(), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, classify },
    );
    if (!t.access_token) throw new PlatformError("invalid", "Google did not return an access token.");
    if (!t.refresh_token) {
      throw new PlatformError("invalid", "Google did not return a refresh token. Remove AgencyOS from your Google account's third-party access and connect again.");
    }
    const scopes = (t.scope ?? "").split(/\s+/).filter(Boolean);
    if (!scopes.includes("https://www.googleapis.com/auth/adwords")) {
      throw new PlatformError("permission", "Google access was granted without the Google Ads permission. Connect again and allow it.");
    }
    const tokens: TokenSet = {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      accessExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
    };
    const me = await requestJson<{ sub?: string; email?: string }>(endpoints.googleUserinfo(), {
      headers: { authorization: `Bearer ${tokens.accessToken}` }, classify,
    });
    if (!me.sub) throw new PlatformError("invalid", "Google did not return the user's ID.");
    return { tokens, identity: { id: me.sub, name: me.email ?? null }, scopes, connectionExpiresAt: null };
  },

  async refresh(tokens) {
    if (!tokens.refreshToken) throw new PlatformError("auth", "Google access has expired. Reconnect Google Ads.");
    const body = new URLSearchParams({
      client_id: env("GOOGLE_ADS_CLIENT_ID"), client_secret: env("GOOGLE_ADS_CLIENT_SECRET"),
      refresh_token: tokens.refreshToken, grant_type: "refresh_token",
    });
    const t = await requestJson<{ access_token?: string; expires_in?: number }>(endpoints.googleToken(), {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, classify,
    });
    if (!t.access_token) throw new PlatformError("auth", "Google did not return a new access token.");
    return { ...tokens, accessToken: t.access_token, accessExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString() };
  },

  async listAccounts(tokens): Promise<ExternalAccount[]> {
    const list = await requestJson<{ resourceNames?: string[] }>(`${endpoints.googleAds()}/customers:listAccessibleCustomers`, {
      headers: headers(tokens, null), classify,
    });
    const ids = (list.resourceNames ?? []).map((r) => r.split("/")[1]).filter((id): id is string => !!id && digits(id));
    const out = new Map<string, ExternalAccount>();
    for (const id of ids) {
      type C = { customer?: { id?: string; descriptiveName?: string; currencyCode?: string; timeZone?: string; manager?: boolean; status?: string } };
      let rows: C[];
      try {
        rows = await search<C>(tokens, id,
          "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager, customer.status FROM customer LIMIT 1", id);
      } catch (err) {
        // Accounts the user can list but not query (e.g. cancelled) are skipped.
        if (err instanceof PlatformError && (err.kind === "permission" || err.kind === "invalid")) continue;
        throw err;
      }
      const c = rows[0]?.customer;
      if (!c?.id) continue;
      if (!c.manager) {
        out.set(c.id, { externalId: c.id, name: c.descriptiveName || c.id, currency: c.currencyCode ?? null, timeZone: c.timeZone ?? null, status: c.status ?? null, parentId: null });
        continue;
      }
      // Manager account: list the client accounts beneath it.
      type CC = { customerClient?: { id?: string; descriptiveName?: string; currencyCode?: string; timeZone?: string; manager?: boolean; status?: string } };
      const clients = await search<CC>(tokens, c.id,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.level <= 1", c.id);
      for (const row of clients) {
        const cc = row.customerClient;
        if (!cc?.id || cc.manager || out.has(cc.id)) continue;
        out.set(cc.id, { externalId: cc.id, name: cc.descriptiveName || cc.id, currency: cc.currencyCode ?? null, timeZone: cc.timeZone ?? null, status: cc.status ?? null, parentId: c.id });
      }
    }
    return [...out.values()];
  },

  async listCampaigns(tokens, account: ApiAccount) {
    if (!digits(account.externalId)) throw new PlatformError("invalid", "Invalid Google Ads customer ID.");
    type R = { campaign?: { id?: string; name?: string; status?: string; advertisingChannelType?: string } };
    const rows = await search<R>(tokens, account.externalId,
      "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type FROM campaign WHERE campaign.status != 'REMOVED'",
      account.parentId);
    return rows.filter((r) => r.campaign?.id).map((r) => ({
      externalId: String(r.campaign!.id), name: r.campaign!.name || String(r.campaign!.id),
      status: r.campaign!.status ?? null, objective: r.campaign!.advertisingChannelType ?? null,
    }));
  },

  async dailyPerformance(tokens, account, campaignIds, from, to) {
    if (!digits(account.externalId)) throw new PlatformError("invalid", "Invalid Google Ads customer ID.");
    const ids = campaignIds.filter(digits);
    if (ids.length === 0) return [];
    const out: DailyMetrics[] = [];
    for (const [since, until] of dateChunks(from, to, this.maxDaysPerRequest)) {
      const rows = await search<GRow>(tokens, account.externalId,
        "SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, " +
        "metrics.conversions_value, metrics.average_cpc, metrics.average_cpm, metrics.ctr FROM campaign " +
        `WHERE segments.date BETWEEN '${since}' AND '${until}' AND campaign.id IN (${ids.join(", ")})`,
        account.parentId);
      for (const row of rows) {
        const m = normalizeGoogleRow(row);
        if (m) out.push(m);
      }
    }
    return out;
  },
};
