import "server-only";
import { endpoints, env } from "./config";
import { dateChunks, decimalOrNull, intOrNull, intOrZero, requestJson, type Classifier } from "./http";
import { PlatformError, type ApiAccount, type Connector, type DailyMetrics, type ExternalAccount, type TokenSet } from "./types";

/**
 * TikTok API for Business (v1.3). Access tokens do not expire on a schedule but
 * stop working when the advertiser revokes access. Every response carries a
 * `code` (0 = success) next to the HTTP status.
 */
type TikTokBody<T> = { code?: number; message?: string; request_id?: string; data?: T };

// Codes documented for authorization and throttling; anything else non-zero is treated as invalid input.
const AUTH_CODES = new Set([40102, 40104, 40105]);
const RATE_CODES = new Set([40100, 40133]);

const classify: Classifier = (status, body) => {
  const b = body as TikTokBody<unknown> | null;
  if (status < 400 && b && b.code === 0) return null;
  const code = b?.code;
  const message = b?.message ? `TikTok: ${b.message}` : `TikTok answered with HTTP ${status}.`;
  if (code !== undefined && AUTH_CODES.has(code)) return new PlatformError("auth", message, String(code));
  if (status === 429 || (code !== undefined && RATE_CODES.has(code))) return new PlatformError("rate_limit", message, String(code ?? status));
  if (status >= 500 || (code !== undefined && code >= 50000)) return new PlatformError("transient", message, String(code ?? status));
  if (code === 40001) return new PlatformError("permission", message, "40001");
  return new PlatformError("invalid", message, String(code ?? status));
};

function apiUrl(path: string, params: Record<string, string>) {
  const url = new URL(`${endpoints.tiktokApi()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

const get = <T,>(tokens: TokenSet, path: string, params: Record<string, string>) =>
  requestJson<TikTokBody<T>>(apiUrl(path, params), { headers: { "Access-Token": tokens.accessToken }, classify }).then((b) => b.data as T);

type ReportRow = { dimensions?: { campaign_id?: string; stat_time_day?: string }; metrics?: Record<string, string | number | undefined> };

export function normalizeTikTokRow(row: ReportRow): DailyMetrics | null {
  const id = row.dimensions?.campaign_id;
  const day = row.dimensions?.stat_time_day?.slice(0, 10);
  if (!id || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const m = row.metrics ?? {};
  return {
    externalCampaignId: String(id),
    date: day,
    spend: decimalOrNull(m.spend) ?? "0",
    impressions: intOrZero(m.impressions),
    reach: intOrNull(m.reach),
    clicks: intOrZero(m.clicks),
    conversions: decimalOrNull(m.conversion),
    conversionValue: null, // not requested: TikTok's value metrics depend on the optimization event
    cpc: decimalOrNull(m.cpc),
    cpm: decimalOrNull(m.cpm),
    ctr: decimalOrNull(m.ctr), // TikTok reports CTR as a percentage
    roas: decimalOrNull(m.complete_payment_roas),
    raw: row as Record<string, unknown>,
  };
}

export const tiktok: Connector = {
  platform: "tiktok",
  metrics: { reach: true, conversionValue: false, roas: true },
  maxDaysPerRequest: 30,

  authorizeUrl(state, redirectUri) {
    const url = new URL(endpoints.tiktokAuthorize());
    url.searchParams.set("app_id", env("TIKTOK_APP_ID"));
    url.searchParams.set("state", state);
    url.searchParams.set("redirect_uri", redirectUri);
    return url.toString();
  },

  async exchangeCode(code) {
    const body = await requestJson<TikTokBody<{ access_token?: string; advertiser_ids?: string[]; scope?: number[] }>>(
      `${endpoints.tiktokApi()}/oauth2/access_token/`,
      { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ app_id: env("TIKTOK_APP_ID"), secret: env("TIKTOK_APP_SECRET"), auth_code: code }), classify },
    );
    const token = body.data?.access_token;
    if (!token) throw new PlatformError("invalid", "TikTok did not return an access token.");
    const tokens: TokenSet = { accessToken: token, accessExpiresAt: null };
    const me = await get<{ core_user_id?: string; id?: string; display_name?: string; email?: string }>(tokens, "user/info/", {});
    const id = me?.core_user_id ?? me?.id;
    if (!id) throw new PlatformError("invalid", "TikTok did not return the user's ID.");
    return {
      tokens,
      identity: { id: String(id), name: me.display_name ?? me.email ?? null },
      scopes: (body.data?.scope ?? []).map(String),
      connectionExpiresAt: null,
    };
  },

  async listAccounts(tokens): Promise<ExternalAccount[]> {
    const list = await get<{ list?: { advertiser_id?: string; advertiser_name?: string }[] }>(tokens, "oauth2/advertiser/get/", {
      app_id: env("TIKTOK_APP_ID"), secret: env("TIKTOK_APP_SECRET"),
    });
    const ids = (list?.list ?? []).map((a) => a.advertiser_id).filter((x): x is string => !!x && /^\d{1,30}$/.test(x));
    const out: ExternalAccount[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const info = await get<{ list?: { advertiser_id?: string; name?: string; currency?: string; timezone?: string; status?: string }[] }>(
        tokens, "advertiser/info/", {
          advertiser_ids: JSON.stringify(batch),
          fields: JSON.stringify(["advertiser_id", "name", "currency", "timezone", "status"]),
        });
      for (const a of info?.list ?? []) {
        if (!a.advertiser_id) continue;
        out.push({ externalId: a.advertiser_id, name: a.name || a.advertiser_id, currency: a.currency ?? null, timeZone: a.timezone ?? null, status: a.status ?? null });
      }
    }
    return out;
  },

  async listCampaigns(tokens, account: ApiAccount) {
    const out: { externalId: string; name: string; status: string | null; objective: string | null }[] = [];
    for (let page = 1; page <= 100; page++) {
      const data = await get<{ list?: { campaign_id?: string; campaign_name?: string; operation_status?: string; objective_type?: string }[]; page_info?: { total_page?: number } }>(
        tokens, "campaign/get/", {
          advertiser_id: account.externalId, page: String(page), page_size: "100",
          fields: JSON.stringify(["campaign_id", "campaign_name", "operation_status", "objective_type"]),
        });
      for (const c of data?.list ?? []) {
        if (c.campaign_id) out.push({ externalId: c.campaign_id, name: c.campaign_name || c.campaign_id, status: c.operation_status ?? null, objective: c.objective_type ?? null });
      }
      if (page >= (data?.page_info?.total_page ?? 1)) break;
    }
    return out;
  },

  async dailyPerformance(tokens, account, campaignIds, from, to) {
    const out: DailyMetrics[] = [];
    for (const [since, until] of dateChunks(from, to, this.maxDaysPerRequest)) {
      for (let page = 1; page <= 100; page++) {
        const data = await get<{ list?: ReportRow[]; page_info?: { total_page?: number } }>(tokens, "report/integrated/get/", {
          advertiser_id: account.externalId,
          report_type: "BASIC",
          data_level: "AUCTION_CAMPAIGN",
          dimensions: JSON.stringify(["campaign_id", "stat_time_day"]),
          metrics: JSON.stringify(["spend", "impressions", "reach", "clicks", "cpc", "cpm", "ctr", "conversion", "complete_payment_roas"]),
          filtering: JSON.stringify([{ field_name: "campaign_ids", filter_type: "IN", filter_value: JSON.stringify(campaignIds) }]),
          start_date: since, end_date: until, page: String(page), page_size: "1000",
        });
        for (const row of data?.list ?? []) {
          const m = normalizeTikTokRow(row);
          if (m) out.push(m);
        }
        if (page >= (data?.page_info?.total_page ?? 1)) break;
      }
    }
    return out;
  },
};
