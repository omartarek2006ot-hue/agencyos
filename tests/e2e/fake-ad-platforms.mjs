// Local simulator of the Meta Marketing API, Google Ads API and TikTok API for
// Business, used only by the test suite (INTEGRATIONS_TEST_API_BASE). It answers
// with the documented request/response shapes so the OAuth flow, pagination,
// token refresh, retries and error handling can be exercised without real
// credentials. It is NOT evidence that the live APIs behave the same way.
//
//   node tests/e2e/fake-ad-platforms.mjs            (port FAKE_ADS_PORT, default 4010)
//   POST /__control {"platform":"meta","mode":"rate_limit","count":3}   modes: ok | rate_limit | expired | revoked | server_error
//   POST /__control {"restate": true}   changes reported values (simulates platform restatements)
//   GET  /__state                       call counters
import http from "node:http";

const PORT = Number(process.env.FAKE_ADS_PORT || 4010);
const state = { modes: {}, version: 1, calls: {}, google: { access: "g-access-1" } };

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
const count = (k) => (state.calls[k] = (state.calls[k] || 0) + 1);
const readBody = (req) => new Promise((resolve) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => resolve(b));
});

function days(from, to) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
// Deterministic metrics per campaign and day.
function metrics(campaignId, date) {
  const day = Number(date.slice(8, 10));
  const seed = (Number(String(campaignId).slice(-2)) || 7) + day;
  const impressions = 1000 * seed;
  const clicks = 12 * seed;
  const spend = (seed * 37.5 * state.version).toFixed(2);
  return { impressions, clicks, spend, reach: Math.round(impressions * 0.7), conversions: seed % 5, value: (seed * 210).toFixed(2) };
}

/** Consumes one forced failure for the platform, if any. Returns the mode to apply. */
function forced(platform) {
  const m = state.modes[platform];
  if (!m || m.mode === "ok") return null;
  if (m.count !== undefined) {
    if (m.count <= 0) return null;
    m.count--;
  }
  return m.mode;
}

function redirectBack(res, url, params) {
  const target = new URL(url.searchParams.get("redirect_uri"));
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
  target.searchParams.set("state", url.searchParams.get("state") || "");
  res.writeHead(302, { location: target.toString() });
  res.end();
}

// ---------------------------------------------------------------- Meta
const META_ACCOUNTS = [
  { id: "act_5550001", account_id: "5550001", name: "Nile Cosmetics · Meta", currency: "EGP", timezone_name: "Africa/Cairo", account_status: 1 },
  { id: "act_5550002", account_id: "5550002", name: "Sahel Resorts · Meta", currency: "EGP", timezone_name: "Africa/Cairo", account_status: 1 },
];
const META_CAMPAIGNS = {
  act_5550001: [
    { id: "23850001", name: "Winter | Prospecting", status: "ACTIVE", objective: "OUTCOME_SALES" },
    { id: "23850002", name: "Winter | Retargeting", status: "ACTIVE", objective: "OUTCOME_SALES" },
    { id: "23850003", name: "Winter | Prospecting", status: "PAUSED", objective: "OUTCOME_AWARENESS" }, // same name on purpose
  ],
  act_5550002: [{ id: "23860001", name: "Summer bookings", status: "ACTIVE", objective: "OUTCOME_LEADS" }],
};

function meta(req, res, url, path) {
  const base = `http://127.0.0.1:${PORT}/meta/graph`;
  if (/^\/meta\/v[\d.]+\/dialog\/oauth$/.test(path)) return redirectBack(res, url, { code: `meta-code-${count("meta.code")}` });
  const m = path.match(/^\/meta\/graph\/(v[\d.]+)\/(.*)$/);
  if (!m) return json(res, 404, { error: { message: "not found", code: 803 } });
  const [, v, rest] = m;
  count(`meta.${rest.split("/").pop()}`);
  if (rest === "oauth/access_token") {
    if (url.searchParams.get("fb_exchange_token")) return json(res, 200, { access_token: "meta-long-token", token_type: "bearer", expires_in: 5184000 });
    if (!url.searchParams.get("code") || !url.searchParams.get("client_secret")) return json(res, 400, { error: { message: "Missing code", code: 100 } });
    return json(res, 200, { access_token: "meta-short-token", token_type: "bearer" });
  }
  if (url.searchParams.get("access_token") !== "meta-long-token") {
    return json(res, 400, { error: { message: "Invalid OAuth access token.", type: "OAuthException", code: 190 } });
  }
  const mode = forced("meta");
  if (mode === "rate_limit") return json(res, 400, { error: { message: "User request limit reached", code: 17 } });
  if (mode === "expired") return json(res, 400, { error: { message: "Session has expired", code: 190, error_subcode: 463 } });
  if (mode === "revoked") return json(res, 400, { error: { message: "The user has not authorized application", code: 190, error_subcode: 458 } });
  if (mode === "server_error") return json(res, 500, { error: { message: "An unknown error occurred", code: 1 } });

  if (rest === "me") return json(res, 200, { id: "fb-1001", name: "MUSE Media Buyer" });
  if (rest === "me/permissions") return json(res, 200, { data: [{ permission: "ads_read", status: "granted" }, { permission: "business_management", status: "granted" }] });
  if (rest === "me/adaccounts") {
    // Two pages, to exercise paging.next.
    const page = url.searchParams.get("after") === "p2" ? 1 : 0;
    const next = new URL(`${base}/${v}/me/adaccounts`);
    url.searchParams.forEach((val, key) => next.searchParams.set(key, val));
    next.searchParams.set("after", "p2");
    return json(res, 200, { data: [META_ACCOUNTS[page]], paging: page === 0 ? { next: next.toString() } : {} });
  }
  const camp = rest.match(/^(act_\d+)\/campaigns$/);
  if (camp) return json(res, 200, { data: META_CAMPAIGNS[camp[1]] || [] });
  const ins = rest.match(/^(act_\d+)\/insights$/);
  if (ins) {
    const range = JSON.parse(url.searchParams.get("time_range") || "{}");
    const ids = JSON.parse(url.searchParams.get("filtering") || "[]")[0]?.value || [];
    const data = [];
    for (const id of ids) {
      for (const date of days(range.since, range.until)) {
        const x = metrics(id, date);
        data.push({
          campaign_id: id, date_start: date, date_stop: date, spend: x.spend, impressions: String(x.impressions), reach: String(x.reach),
          clicks: String(x.clicks), cpc: (Number(x.spend) / x.clicks).toFixed(6), cpm: ((Number(x.spend) / x.impressions) * 1000).toFixed(6),
          ctr: ((x.clicks / x.impressions) * 100).toFixed(6),
          // The same purchases appear under several action types.
          actions: [{ action_type: "omni_purchase", value: String(x.conversions) }, { action_type: "purchase", value: String(x.conversions) },
            { action_type: "link_click", value: String(x.clicks) }],
          action_values: [{ action_type: "omni_purchase", value: x.value }, { action_type: "purchase", value: x.value }],
          purchase_roas: [{ action_type: "omni_purchase", value: (Number(x.value) / Number(x.spend)).toFixed(6) }],
        });
      }
    }
    return json(res, 200, { data, paging: {} });
  }
  return json(res, 404, { error: { message: `Unknown path ${rest}`, code: 803 } });
}

// ---------------------------------------------------------------- Google
const G_CAMPAIGNS = { "1112223333": [["901", "Search | Brand"], ["902", "Performance Max"]], "4445556666": [["911", "Search | Generic"]] };

async function google(req, res, url, path) {
  if (path === "/google/auth") return redirectBack(res, url, { code: `g-code-${count("google.code")}`, scope: "https://www.googleapis.com/auth/adwords" });
  if (path === "/google/token") {
    const p = new URLSearchParams(await readBody(req));
    count(`google.token.${p.get("grant_type")}`);
    if (state.modes.google?.mode === "revoked") return json(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    if (p.get("grant_type") === "authorization_code") {
      state.google.access = "g-access-1";
      return json(res, 200, { access_token: state.google.access, refresh_token: "g-refresh", expires_in: 3599, scope: "https://www.googleapis.com/auth/adwords openid email", token_type: "Bearer" });
    }
    if (p.get("grant_type") === "refresh_token" && p.get("refresh_token") === "g-refresh") {
      state.google.access = `g-access-${count("google.refreshes") + 1}`;
      return json(res, 200, { access_token: state.google.access, expires_in: 3599, token_type: "Bearer" });
    }
    return json(res, 400, { error: "invalid_request" });
  }
  if (path === "/google/userinfo") return json(res, 200, { sub: "g-777", email: "ads@muse.test" });
  const m = path.match(/^\/google\/ads\/v\d+\/customers(?::listAccessibleCustomers|\/(\d+)\/googleAds:search)$/);
  if (!m) return json(res, 404, { error: { code: 404, status: "NOT_FOUND", message: "Not found" } });
  if (req.headers.authorization !== `Bearer ${state.google.access}`) {
    return json(res, 401, { error: { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } });
  }
  if (!req.headers["developer-token"]) return json(res, 403, { error: { code: 403, status: "PERMISSION_DENIED", message: "Developer token missing" } });
  const mode = forced("google");
  if (mode === "rate_limit") return json(res, 429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Too many requests" } }, { "retry-after": "0" });
  if (mode === "server_error") return json(res, 503, { error: { code: 503, status: "UNAVAILABLE", message: "Backend error" } });
  if (!m[1]) return json(res, 200, { resourceNames: ["customers/1112223333", "customers/9998887777"] });
  const customer = m[1];
  const { query, pageToken } = JSON.parse(await readBody(req) || "{}");
  count(`google.search.${customer}`);
  if (/FROM customer_client/.test(query)) {
    return json(res, 200, { results: [{ customerClient: { id: "4445556666", descriptiveName: "Sahel Resorts · Google", currencyCode: "EGP", timeZone: "Africa/Cairo", manager: false, status: "ENABLED" } }] });
  }
  if (/FROM customer /.test(query)) {
    if (customer === "9998887777") return json(res, 200, { results: [{ customer: { id: customer, descriptiveName: "MUSE MCC", manager: true, currencyCode: "EGP", timeZone: "Africa/Cairo", status: "ENABLED" } }] });
    return json(res, 200, { results: [{ customer: { id: customer, descriptiveName: "Nile Cosmetics · Google", currencyCode: "EGP", timeZone: "Africa/Cairo", manager: false, status: "ENABLED" } }] });
  }
  if (customer === "4445556666" && req.headers["login-customer-id"] !== "9998887777") {
    return json(res, 403, { error: { code: 403, status: "PERMISSION_DENIED", message: "User doesn't have permission to access customer. Note: If you're accessing a client customer, the manager's customer id must be set in the 'login-customer-id' header." } });
  }
  if (/segments\.date BETWEEN/.test(query)) {
    const [, from, to] = query.match(/BETWEEN '(\d{4}-\d{2}-\d{2})' AND '(\d{4}-\d{2}-\d{2})'/);
    const ids = (query.match(/campaign\.id IN \(([^)]*)\)/)?.[1] || "").split(",").map((s) => s.trim()).filter(Boolean);
    const results = [];
    for (const id of ids) for (const date of days(from, to)) {
      const x = metrics(id, date);
      results.push({
        campaign: { resourceName: `customers/${customer}/campaigns/${id}`, id },
        segments: { date },
        metrics: {
          costMicros: String(Math.round(Number(x.spend) * 1e6)), impressions: String(x.impressions), clicks: String(x.clicks),
          conversions: x.conversions, conversionsValue: Number(x.value), averageCpc: Math.round((Number(x.spend) / x.clicks) * 1e6),
          averageCpm: Math.round((Number(x.spend) / x.impressions) * 1e9), ctr: x.clicks / x.impressions,
        },
      });
    }
    // Two pages, to exercise nextPageToken.
    const half = Math.ceil(results.length / 2);
    if (pageToken === "p2") return json(res, 200, { results: results.slice(half) });
    return json(res, 200, results.length > 1 ? { results: results.slice(0, half), nextPageToken: "p2" } : { results });
  }
  if (/FROM campaign/.test(query)) {
    return json(res, 200, { results: (G_CAMPAIGNS[customer] || []).map(([id, name]) => ({ campaign: { id, name, status: "ENABLED", advertisingChannelType: "SEARCH" } })) });
  }
  return json(res, 400, { error: { code: 400, status: "INVALID_ARGUMENT", message: "Unsupported query" } });
}

// ---------------------------------------------------------------- TikTok
async function tiktok(req, res, url, path) {
  if (path === "/tiktok/auth") return redirectBack(res, url, { auth_code: `tt-code-${count("tiktok.code")}`, code: `tt-code-${state.calls["tiktok.code"]}` });
  const m = path.match(/^\/tiktok\/open_api\/v1\.3\/(.*)$/);
  if (!m) return json(res, 404, { code: 40400, message: "Not found" });
  const rest = m[1];
  count(`tiktok.${rest}`);
  if (rest === "oauth2/access_token/") {
    const body = JSON.parse(await readBody(req) || "{}");
    if (!body.auth_code || !body.secret) return json(res, 200, { code: 40000, message: "auth_code is required" });
    return json(res, 200, { code: 0, message: "OK", data: { access_token: "tt-token", advertiser_ids: ["7001"], scope: [4, 5] } });
  }
  if (req.headers["access-token"] !== "tt-token") return json(res, 200, { code: 40105, message: "Access token is invalid or expired." });
  const mode = forced("tiktok");
  if (mode === "rate_limit") return json(res, 200, { code: 40100, message: "Too many requests." });
  if (mode === "expired" || mode === "revoked") return json(res, 200, { code: 40105, message: "Access token is invalid or expired." });
  if (mode === "server_error") return json(res, 200, { code: 50000, message: "System error." });
  if (rest === "user/info/") return json(res, 200, { code: 0, data: { core_user_id: "tt-42", display_name: "MUSE TikTok" } });
  if (rest === "oauth2/advertiser/get/") return json(res, 200, { code: 0, data: { list: [{ advertiser_id: "7001", advertiser_name: "Nile Cosmetics · TikTok" }] } });
  if (rest === "advertiser/info/") return json(res, 200, { code: 0, data: { list: [{ advertiser_id: "7001", name: "Nile Cosmetics · TikTok", currency: "EGP", timezone: "Africa/Cairo", status: "STATUS_ENABLE" }] } });
  if (rest === "campaign/get/") return json(res, 200, { code: 0, data: { list: [{ campaign_id: "1790001", campaign_name: "Winter UGC", operation_status: "ENABLE", objective_type: "WEB_CONVERSIONS" }], page_info: { total_page: 1 } } });
  if (rest === "report/integrated/get/") {
    const ids = JSON.parse(JSON.parse(url.searchParams.get("filtering") || "[]")[0]?.filter_value || "[]");
    const list = [];
    for (const id of ids) for (const date of days(url.searchParams.get("start_date"), url.searchParams.get("end_date"))) {
      const x = metrics(id, date);
      list.push({ dimensions: { campaign_id: id, stat_time_day: `${date} 00:00:00` }, metrics: {
        spend: x.spend, impressions: String(x.impressions), reach: String(x.reach), clicks: String(x.clicks),
        cpc: (Number(x.spend) / x.clicks).toFixed(2), cpm: ((Number(x.spend) / x.impressions) * 1000).toFixed(2),
        ctr: ((x.clicks / x.impressions) * 100).toFixed(2), conversion: String(x.conversions), complete_payment_roas: "1.85",
      } });
    }
    return json(res, 200, { code: 0, data: { list, page_info: { page: 1, total_page: 1 } } });
  }
  return json(res, 200, { code: 40002, message: `Unknown endpoint ${rest}` });
}

// ---------------------------------------------------------------- Webhook receiver (alert delivery tests)
const received = [];

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  try {
    if (path === "/__control" && req.method === "POST") {
      const body = JSON.parse(await readBody(req) || "{}");
      if (body.reset) { state.modes = {}; state.version = 1; received.length = 0; }
      if (body.platform) state.modes[body.platform] = { mode: body.mode, count: body.count };
      if (body.restate) state.version++;
      return json(res, 200, { ok: true, state });
    }
    if (path === "/__state") return json(res, 200, { ...state, received });
    if (path === "/webhook" && req.method === "POST") {
      received.push(JSON.parse(await readBody(req) || "{}"));
      return json(res, 200, { ok: true });
    }
    if (path.startsWith("/meta/")) return meta(req, res, url, path);
    if (path.startsWith("/google/")) return google(req, res, url, path);
    if (path.startsWith("/tiktok/")) return tiktok(req, res, url, path);
    json(res, 404, { error: "not found" });
  } catch (err) {
    json(res, 500, { error: String(err) });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`fake ad platforms on ${PORT}`));
