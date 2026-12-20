import { isValidAmount, toDecimal } from "@/lib/money";
import { zonedToUtc } from "@/lib/tz";
import {
  AD_PLATFORMS, ATTRIBUTION_STATUSES, EXPENSE_BEARERS, EXPENSE_CATEGORIES, EXPENSE_PAYMENT_STATUSES, PAYMENT_METHODS, REVENUE_SOURCES,
} from "@/features/finance/schema";
import type { Sheet } from "./parse";

export const IMPORT_KINDS = ["sales", "expenses", "ad_performance", "conversions"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_KIND_LABEL: Record<ImportKind, string> = {
  sales: "Sales", expenses: "Expenses", ad_performance: "Ad performance", conversions: "Conversions",
};

type ColType =
  | "date" | "timestamp" | "money" | "money4" | "count" | "decimal" | "text" | "client" | "campaign" | "currency"
  | { enum: readonly string[]; aliases?: Record<string, string> };

export type Column = { key: string; label: string; aliases: string[]; required?: boolean; type: ColType; max?: number; hint?: string };

const PLATFORM_ALIASES: Record<string, string> = {
  facebook: "meta", instagram: "meta", fb: "meta", ig: "meta", "meta ads": "meta", "facebook ads": "meta",
  "google ads": "google", adwords: "google", youtube: "google", "tiktok ads": "tiktok", twitter: "x",
};
const platform = { enum: AD_PLATFORMS, aliases: PLATFORM_ALIASES };

const COMMON = {
  client: { key: "client", label: "Client", aliases: ["client", "client name", "client id", "customer account", "brand"], type: "client" as const, hint: "Client name or ID" },
  campaign: { key: "campaign", label: "Campaign", aliases: ["campaign", "campaign name", "campaign id", "agencyos campaign", "project"], type: "campaign" as const, hint: "AgencyOS campaign name or ID" },
  currency: { key: "currency", label: "Currency", aliases: ["currency", "currency code", "ccy"], type: "currency" as const, hint: "Defaults to the base currency" },
};

/** Columns per import kind. Keys are the parameter names commit_import expects (client/campaign resolve to *_id). */
export const IMPORT_COLUMNS: Record<ImportKind, Column[]> = {
  sales: [
    { key: "revenue_date", label: "Date", aliases: ["date", "revenue date", "sale date", "order date"], required: true, type: "date" },
    { ...COMMON.client, required: true },
    { key: "amount", label: "Amount", aliases: ["amount", "revenue", "sales", "total", "order total", "gross"], required: true, type: "money" },
    COMMON.currency,
    COMMON.campaign,
    { key: "order_reference", label: "Order reference", aliases: ["order reference", "order ref", "order id", "order number", "order", "reference", "invoice number"], type: "text", max: 120, hint: "Used to skip duplicates" },
    { key: "refund_amount", label: "Refunds", aliases: ["refund", "refunds", "refund amount", "returns"], type: "money" },
    { key: "orders_count", label: "Orders", aliases: ["orders", "orders count", "order count"], type: "count" },
    { key: "new_customers", label: "New customers", aliases: ["new customers", "new customer count"], type: "count" },
    { key: "source", label: "Source", aliases: ["source", "revenue source", "channel"], type: { enum: REVENUE_SOURCES, aliases: { shopify: "ecommerce_store", woocommerce: "ecommerce_store", ecommerce: "ecommerce_store", pos: "pos_system", bank: "bank_statement", client: "client_reported" } }, hint: "Defaults to client reported" },
    { key: "attribution_status", label: "Attribution", aliases: ["attribution", "attribution status"], type: { enum: ATTRIBUTION_STATUSES }, hint: "Defaults to unattributed" },
    { key: "ad_platform", label: "Platform", aliases: ["platform", "ad platform"], type: platform },
    { key: "description", label: "Description", aliases: ["description", "notes", "note", "memo"], type: "text", max: 500 },
  ],
  expenses: [
    { key: "expense_date", label: "Date", aliases: ["date", "expense date", "spent on"], required: true, type: "date" },
    { key: "category", label: "Category", aliases: ["category", "type", "expense category"], required: true, type: { enum: EXPENSE_CATEGORIES, aliases: { ads: "advertising", "ad spend": "advertising", media: "advertising", photo: "photography", video: "videography", design: "graphic_design", influencer: "influencers", fees: "agency_fees", "agency fee": "agency_fees", transport: "transportation" } } },
    { key: "amount", label: "Amount", aliases: ["amount", "cost", "total", "spend"], required: true, type: "money" },
    { key: "description", label: "Description", aliases: ["description", "details", "item", "memo"], required: true, type: "text", max: 500 },
    COMMON.currency,
    { ...COMMON.client, hint: "Leave empty for MUSE's own costs" },
    COMMON.campaign,
    { key: "vendor", label: "Vendor", aliases: ["vendor", "supplier", "payee"], type: "text", max: 160 },
    { key: "paid_by", label: "Paid by", aliases: ["paid by", "bearer", "borne by"], type: { enum: EXPENSE_BEARERS, aliases: { muse: "agency", us: "agency" } }, hint: "client or agency" },
    { key: "payment_status", label: "Payment status", aliases: ["payment status", "status", "paid"], type: { enum: EXPENSE_PAYMENT_STATUSES, aliases: { partial: "partially_paid", yes: "paid", no: "unpaid" } }, hint: "Defaults to unpaid" },
    { key: "payment_method", label: "Payment method", aliases: ["payment method", "method"], type: { enum: PAYMENT_METHODS, aliases: { transfer: "bank_transfer", "bank": "bank_transfer", "credit card": "card" } } },
    { key: "ad_platform", label: "Platform", aliases: ["platform", "ad platform"], type: platform, hint: "Advertising only" },
  ],
  ad_performance: [
    { key: "performance_date", label: "Date", aliases: ["date", "day", "reporting date", "reporting starts"], required: true, type: "date" },
    { ...COMMON.campaign, required: true },
    { key: "platform", label: "Platform", aliases: ["platform", "ad platform", "network"], required: true, type: platform },
    { key: "reported_spend", label: "Spend", aliases: ["spend", "amount spent", "cost", "ad spend"], required: true, type: "money" },
    COMMON.currency,
    { ...COMMON.client, hint: "Only to tell apart campaigns with the same name" },
    { key: "external_campaign_id", label: "Platform campaign ID", aliases: ["platform campaign id", "external campaign id", "campaign id on platform", "ad campaign id"], type: "text", max: 120 },
    { key: "impressions", label: "Impressions", aliases: ["impressions", "impr", "impr."], type: "count" },
    { key: "reach", label: "Reach", aliases: ["reach"], type: "count" },
    { key: "clicks", label: "Clicks", aliases: ["clicks", "link clicks"], type: "count" },
    { key: "conversions", label: "Conversions", aliases: ["conversions", "results", "purchases", "conv."], type: "decimal" },
    { key: "leads", label: "Leads", aliases: ["leads"], type: "count" },
    { key: "reported_conversion_value", label: "Conversion value", aliases: ["conversion value", "purchase value", "purchases conversion value", "conv. value", "revenue"], type: "money" },
    { key: "reported_roas", label: "Platform ROAS", aliases: ["roas", "platform roas", "purchase roas"], type: "money4" },
    { key: "reported_cpc", label: "CPC", aliases: ["cpc", "cost per click", "avg. cpc"], type: "money4" },
    { key: "reported_cpm", label: "CPM", aliases: ["cpm", "cost per 1000 impressions", "avg. cpm"], type: "money4" },
    { key: "reported_ctr", label: "CTR %", aliases: ["ctr", "ctr %", "click-through rate"], type: "money4" },
    { key: "notes", label: "Notes", aliases: ["notes", "note"], type: "text", max: 500 },
  ],
  conversions: [
    { ...COMMON.client, required: true },
    { key: "order_reference", label: "Order reference", aliases: ["order reference", "order ref", "order id", "order number", "order", "conversion id"], required: true, type: "text", max: 120 },
    { key: "converted_at", label: "Converted at", aliases: ["converted at", "conversion time", "conversion date", "order date", "date"], required: true, type: "timestamp" },
    { key: "value", label: "Value", aliases: ["value", "order value", "amount", "revenue"], required: true, type: "money" },
    COMMON.currency,
    { key: "platform", label: "Touch platform", aliases: ["platform", "touch platform", "ad platform", "source platform"], type: platform },
    COMMON.campaign,
    { key: "external_campaign_id", label: "Platform campaign ID", aliases: ["platform campaign id", "external campaign id"], type: "text", max: 120 },
    { key: "touched_at", label: "Touched at", aliases: ["touched at", "touch time", "click time", "interaction time"], type: "timestamp" },
    { key: "interaction", label: "Interaction", aliases: ["interaction", "touch type"], type: { enum: ["click", "view"], aliases: { impression: "view" } } },
  ],
};

export type Lookups = {
  timezone: string;
  baseCurrency: string;
  currencies: Set<string>;
  /** Exchange-rate effective dates per non-base currency (any order). */
  rateDates: Map<string, string[]>;
  clients: { id: string; name: string }[];
  campaigns: { id: string; name: string; client_id: string }[];
};

export type RowResult = {
  line: number; // 1-based line in the file, header = 1
  values: Record<string, string | null>;
  display: Record<string, string>;
  errors: string[];
  duplicate: string | null;
};

export type ValidationResult = {
  columns: Column[];
  matched: Record<string, string>; // column key -> header as written in the file
  ignored: string[];
  missing: string[];
  rows: RowResult[];
};

export const normalizeHeader = (h: string) => h.toLowerCase().replace(/[_\-]+/g, " ").replace(/[^a-z0-9.% ]+/g, "").replace(/\s+/g, " ").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "1,234.50" -> "1234.50"; a comma used any other way is rejected (it may be a decimal comma). */
export function cleanNumber(raw: string): string | null {
  const s = raw.replace(/[\s\u00a0]/g, "").replace(/^(EGP|USD|EUR|SAR|AED|GBP|\$|€|£)/i, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return s.replace(/,/g, "");
  if (s.includes(",")) return null;
  return s;
}

function excelSerialToIso(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86_400_000)).toISOString();
}

function validIso(d: string): boolean {
  const [y, m, day] = d.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day && y >= 2000 && y <= 2100;
}

/** Accepts YYYY-MM-DD, YYYY/MM/DD and Excel date serials. Day/month orders are refused (they are ambiguous). */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToIso(Number(s)).slice(0, 10);
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return validIso(iso) ? iso : null;
}

/** Date with optional time; wall-clock times are read in the organization's time zone. Returns an ISO instant. */
export function parseTimestamp(raw: string, timeZone: string): string | null {
  const s = raw.trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const wall = excelSerialToIso(Number(s)); // serial is wall-clock time
    return zonedToUtc(wall.slice(0, 10), wall.slice(11, 16), timeZone).toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  if (!validIso(date)) return null;
  const hh = Number(m[4] ?? 0), mm = Number(m[5] ?? 0);
  if (hh > 23 || mm > 59) return null;
  return zonedToUtc(date, `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`, timeZone).toISOString();
}

function enumValue(raw: string, spec: { enum: readonly string[]; aliases?: Record<string, string> }): string | null {
  const k = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const snake = k.replace(/[ -]+/g, "_");
  if (spec.enum.includes(snake)) return snake;
  const alias = spec.aliases?.[k];
  return alias && spec.enum.includes(alias) ? alias : null;
}

const fold = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function matchColumns(kind: ImportKind, headers: string[]) {
  const columns = IMPORT_COLUMNS[kind];
  const matched: Record<string, number> = {};
  const used = new Set<number>();
  const normalized = headers.map(normalizeHeader);
  for (const col of columns) {
    const names = [normalizeHeader(col.label), ...col.aliases.map(normalizeHeader)];
    const idx = normalized.findIndex((h, i) => !used.has(i) && names.includes(h));
    if (idx >= 0) { matched[col.key] = idx; used.add(idx); }
  }
  return {
    matched,
    ignored: headers.filter((h, i) => !used.has(i) && h.trim() !== ""),
    missing: columns.filter((c) => c.required && matched[c.key] === undefined).map((c) => c.label),
  };
}

export function validateSheet(kind: ImportKind, sheet: Sheet, lk: Lookups): ValidationResult {
  const columns = IMPORT_COLUMNS[kind];
  const { matched, ignored, missing } = matchColumns(kind, sheet.headers);
  const result: ValidationResult = {
    columns, matched: Object.fromEntries(Object.entries(matched).map(([k, i]) => [k, sheet.headers[i]])), ignored, missing, rows: [],
  };
  if (missing.length) return result;

  const clientsByName = new Map<string, { id: string; name: string }[]>();
  for (const c of lk.clients) clientsByName.set(fold(c.name), [...(clientsByName.get(fold(c.name)) ?? []), c]);
  const clientById = new Map(lk.clients.map((c) => [c.id.toLowerCase(), c]));
  const campaignById = new Map(lk.campaigns.map((c) => [c.id.toLowerCase(), c]));

  sheet.rows.forEach((cells, i) => {
    const row: RowResult = { line: i + 2, values: {}, display: {}, errors: [], duplicate: null };
    const get = (key: string) => (matched[key] === undefined ? "" : (cells[matched[key]] ?? "").trim());
    let clientId: string | null = null;

    for (const col of columns) {
      const raw = get(col.key);
      row.display[col.key] = raw;
      if (col.type === "campaign") continue; // resolved after the client
      if (raw === "") {
        if (col.required) row.errors.push(`${col.label} is required`);
        if (col.type === "currency") row.values.currency = lk.baseCurrency;
        else if (col.type !== "client") row.values[col.key] = null;
        continue;
      }
      const t = col.type;
      if (t === "date") {
        const d = parseDate(raw);
        if (!d) row.errors.push(`${col.label}: use YYYY-MM-DD (got “${raw}”)`);
        row.values[col.key] = d;
      } else if (t === "timestamp") {
        const d = parseTimestamp(raw, lk.timezone);
        if (!d) row.errors.push(`${col.label}: use YYYY-MM-DD or YYYY-MM-DD HH:MM (got “${raw}”)`);
        row.values[col.key] = d;
      } else if (t === "money" || t === "money4" || t === "decimal") {
        const n = cleanNumber(raw);
        const scale = t === "money" ? 2 : 4;
        if (n === null || !isValidAmount(n, { scale })) row.errors.push(`${col.label}: “${raw}” is not a number with up to ${scale} decimals (use . for decimals)`);
        row.values[col.key] = n !== null && isValidAmount(n, { scale }) ? n : null;
      } else if (t === "count") {
        const n = cleanNumber(raw);
        if (n === null || !/^\d{1,12}$/.test(n)) row.errors.push(`${col.label}: “${raw}” is not a whole number`);
        row.values[col.key] = n !== null && /^\d{1,12}$/.test(n) ? n : null;
      } else if (t === "text") {
        if (col.max && raw.length > col.max) row.errors.push(`${col.label} is longer than ${col.max} characters`);
        row.values[col.key] = raw.slice(0, col.max ?? 500);
      } else if (t === "currency") {
        const c = raw.toUpperCase();
        if (!lk.currencies.has(c)) row.errors.push(`Currency “${raw}” is not supported`);
        row.values.currency = c;
      } else if (t === "client") {
        const byId = UUID.test(raw) ? clientById.get(raw.toLowerCase()) : undefined;
        const byName = byId ? [byId] : clientsByName.get(fold(raw)) ?? [];
        if (byName.length === 1) clientId = byName[0].id;
        else if (byName.length > 1) row.errors.push(`Several clients are called “${raw}”; use the client ID`);
        else row.errors.push(`Client “${raw}” was not found`);
        row.display.client = byName.length === 1 ? byName[0].name : raw;
      } else {
        const v = enumValue(raw, t);
        if (!v) row.errors.push(`${col.label}: “${raw}” is not one of ${t.enum.join(", ").replace(/_/g, " ")}`);
        row.values[col.key] = v;
      }
    }

    // Campaign: by ID, or by exact name within the row's client. Names are never assumed unique.
    const rawCampaign = get("campaign");
    let campaignId: string | null = null;
    if (rawCampaign) {
      const byId = UUID.test(rawCampaign) ? campaignById.get(rawCampaign.toLowerCase()) : undefined;
      const candidates = byId ? [byId] : lk.campaigns.filter((c) => fold(c.name) === fold(rawCampaign) && (!clientId || c.client_id === clientId));
      if (candidates.length === 1) {
        campaignId = candidates[0].id;
        if (clientId && candidates[0].client_id !== clientId) row.errors.push("The campaign belongs to a different client");
        clientId ??= candidates[0].client_id;
        row.display.campaign = candidates[0].name;
      } else if (candidates.length > 1) row.errors.push(`Several campaigns are called “${rawCampaign}”; add the client column or use the campaign ID`);
      else row.errors.push(`Campaign “${rawCampaign}”${clientId ? " was not found for this client" : " was not found"}`);
    } else if (IMPORT_COLUMNS[kind].find((c) => c.key === "campaign")?.required) {
      row.errors.push("Campaign is required");
    }
    if (kind !== "ad_performance") row.values.client_id = clientId;
    row.values.campaign_id = campaignId;
    delete row.values.campaign;
    delete row.values.client;

    kindRules(kind, row);

    // An exchange rate must exist on or before the row's date for a foreign currency.
    const cur = row.values.currency;
    const dateKey = { sales: "revenue_date", expenses: "expense_date", ad_performance: "performance_date", conversions: "converted_at" }[kind];
    const date = row.values[dateKey]?.slice(0, 10);
    if (cur && cur !== lk.baseCurrency && lk.currencies.has(cur) && date) {
      if (!(lk.rateDates.get(cur) ?? []).some((d) => d <= date)) {
        row.errors.push(`No ${cur} exchange rate on or before ${date}; add one in Finance › Exchange rates first`);
      }
    }
    result.rows.push(row);
  });

  markInFileDuplicates(kind, result.rows);
  return result;
}

function kindRules(kind: ImportKind, row: RowResult) {
  const v = row.values;
  const positive = (key: string, label: string) => {
    if (v[key] && !toDecimal(v[key]).greaterThan(0)) row.errors.push(`${label} must be greater than zero`);
  };
  if (kind === "sales") {
    positive("amount", "Amount");
    if (v.refund_amount && v.amount && toDecimal(v.refund_amount).greaterThan(toDecimal(v.amount))) row.errors.push("Refunds cannot exceed the amount");
    v.source ??= "client_reported";
    v.attribution_status ??= "unattributed";
    if (v.attribution_status !== "unattributed" && !v.campaign_id) row.errors.push("Attributed sales need a campaign");
  } else if (kind === "expenses") {
    positive("amount", "Amount");
    v.paid_by ??= v.client_id ? "client" : "agency";
    v.payment_status ??= "unpaid";
    if (!v.client_id && v.paid_by !== "agency") row.errors.push("Expenses without a client are paid by MUSE (paid by: agency)");
    if (v.ad_platform && v.category !== "advertising") row.errors.push("Only advertising expenses have a platform");
  } else if (kind === "ad_performance") {
    if (v.clicks && v.impressions && BigInt(v.clicks) > BigInt(v.impressions) && BigInt(v.impressions) > BigInt(0)) row.errors.push("Clicks cannot exceed impressions");
  } else {
    positive("value", "Value");
    const hasTouch = !!(v.platform || v.campaign_id || v.external_campaign_id || v.touched_at);
    if (hasTouch) {
      if (!v.platform) row.errors.push("A touchpoint needs its platform");
      if (!v.touched_at) row.errors.push("A touchpoint needs the time it happened (touched at)");
      if (!v.campaign_id && !v.external_campaign_id) row.errors.push("A touchpoint needs a campaign or a platform campaign ID");
      if (v.touched_at && v.converted_at && v.touched_at > v.converted_at) row.errors.push("The touchpoint is after the conversion");
      v.interaction ??= "click";
    }
  }
}

function markInFileDuplicates(kind: ImportKind, rows: RowResult[]) {
  if (kind === "expenses") return; // expenses have no natural key; every row is a separate cost
  const seen = new Map<string, RowResult>();
  for (const r of rows) {
    if (r.errors.length) continue;
    const v = r.values;
    let key: string | null = null;
    if (kind === "sales" && v.order_reference) key = `${v.client_id}|${fold(v.order_reference)}`;
    if (kind === "ad_performance") key = `${v.campaign_id}|${v.platform}|${v.performance_date}|${v.external_campaign_id ?? ""}`;
    if (kind === "conversions") key = `${v.client_id}|${fold(v.order_reference ?? "")}`;
    if (!key) continue;
    const first = seen.get(key);
    if (!first) { seen.set(key, r); continue; }
    if (kind === "conversions") {
      // Several rows for one order are its touchpoints; the order itself must agree.
      if (first.values.value !== v.value || first.values.converted_at !== v.converted_at || first.values.currency !== v.currency) {
        r.errors.push(`Order ${v.order_reference} appears on line ${first.line} with a different value, currency or time`);
      }
      continue;
    }
    r.duplicate = `Same as line ${first.line}`;
  }
}

/** Natural keys of valid rows, for checking what is already recorded. */
export function rowKey(kind: ImportKind, v: Record<string, string | null>): string | null {
  if (kind === "sales") return v.order_reference ? `${v.client_id}|${fold(v.order_reference)}` : null;
  if (kind === "conversions") return `${v.client_id}|${fold(v.order_reference ?? "")}`;
  if (kind === "ad_performance") return `${v.campaign_id}|${v.platform}|${v.performance_date}|${v.external_campaign_id ?? ""}`;
  return null;
}

export function summarize(r: ValidationResult) {
  const errors = r.rows.filter((x) => x.errors.length).length;
  const duplicates = r.rows.filter((x) => !x.errors.length && x.duplicate).length;
  return { total: r.rows.length, errors, duplicates, ready: r.rows.length - errors - duplicates };
}
