import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

vi.mock("server-only", () => ({}));

const { decryptSecret, encryptSecret, hasEncryptionKey, safeEqual, sha256 } = await import("@/lib/integrations/crypto");
const { dateChunks, decimalOrNull, intOrNull, intOrZero } = await import("@/lib/integrations/http");
const { normalizeMetaInsight } = await import("@/lib/integrations/meta");
const { normalizeGoogleRow } = await import("@/lib/integrations/google");
const { normalizeTikTokRow } = await import("@/lib/integrations/tiktok");
const { validateWebhookUrl } = await import("@/lib/integrations/scheduler");

describe("token encryption", () => {
  const saved = process.env.INTEGRATIONS_ENCRYPTION_KEY;
  beforeEach(() => { process.env.INTEGRATIONS_ENCRYPTION_KEY = randomBytes(32).toString("base64"); });
  afterEach(() => { process.env.INTEGRATIONS_ENCRYPTION_KEY = saved; });

  it("round-trips and never stores the plaintext", () => {
    const enc = encryptSecret('{"accessToken":"EAAB-secret"}', "conn:1");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(enc).not.toContain("EAAB");
    expect(decryptSecret(enc, "conn:1")).toBe('{"accessToken":"EAAB-secret"}');
    expect(encryptSecret("x", "conn:1")).not.toBe(encryptSecret("x", "conn:1")); // random IV
  });
  it("refuses a ciphertext moved to another record or tampered with", () => {
    const enc = encryptSecret("token", "conn:1");
    expect(() => decryptSecret(enc, "conn:2")).toThrow();
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), "conn:1")).toThrow();
  });
  it("requires a 32-byte key", () => {
    process.env.INTEGRATIONS_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
    expect(hasEncryptionKey()).toBe(false);
    delete process.env.INTEGRATIONS_ENCRYPTION_KEY;
    expect(hasEncryptionKey()).toBe(false);
    expect(() => encryptSecret("x", "c")).toThrow(/INTEGRATIONS_ENCRYPTION_KEY/);
  });
  it("hashes and compares in constant time", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("number parsing", () => {
  it("accepts plain non-negative numbers only", () => {
    expect(decimalOrNull("12.50")).toBe("12.50");
    expect(decimalOrNull(3)).toBe("3");
    expect(decimalOrNull("-1")).toBeNull();
    expect(decimalOrNull("abc")).toBeNull();
    expect(decimalOrNull(Number.NaN)).toBeNull();
    expect(intOrZero("1200")).toBe(1200);
    expect(intOrZero(undefined)).toBe(0);
    expect(intOrNull(undefined)).toBeNull();
  });
  it("splits date ranges into inclusive chunks", () => {
    expect(dateChunks("2026-01-01", "2026-01-05", 2)).toEqual([["2026-01-01", "2026-01-02"], ["2026-01-03", "2026-01-04"], ["2026-01-05", "2026-01-05"]]);
    expect(dateChunks("2026-01-05", "2026-01-01", 30)).toEqual([]);
  });
});

describe("platform normalizers", () => {
  it("Meta: keeps reported values, uses one purchase action type, CTR already a percent", () => {
    const m = normalizeMetaInsight({
      campaign_id: "238500", date_start: "2026-12-01", spend: "1250.40", impressions: "52000", reach: "31000", clicks: "830",
      cpc: "1.506", cpm: "24.05", ctr: "1.596",
      actions: [{ action_type: "purchase", value: "12" }, { action_type: "omni_purchase", value: "14" }, { action_type: "link_click", value: "800" }],
      action_values: [{ action_type: "omni_purchase", value: "8640.00" }],
      purchase_roas: [{ action_type: "omni_purchase", value: "6.91" }],
    })!;
    expect(m).toMatchObject({ externalCampaignId: "238500", date: "2026-12-01", spend: "1250.40", impressions: 52000, reach: 31000, clicks: 830,
      conversions: "14", conversionValue: "8640.00", roas: "6.91", ctr: "1.596" });
    expect(normalizeMetaInsight({ campaign_id: "1", date_start: "2026-12-01" })).toMatchObject({ spend: "0", conversions: null, conversionValue: null, roas: null });
    expect(normalizeMetaInsight({ date_start: "2026-12-01" })).toBeNull();
  });
  it("Google: converts micros, CTR ratio to percent, reports no reach or ROAS", () => {
    const g = normalizeGoogleRow({
      campaign: { id: "777" }, segments: { date: "2026-12-02" },
      metrics: { costMicros: "45230000", impressions: "9000", clicks: "410", conversions: 12.5, conversionsValue: "3100.75", averageCpc: "110317", averageCpm: "5025555", ctr: 0.04555 },
    })!;
    expect(g).toMatchObject({ spend: "45.23", conversions: "12.5", conversionValue: "3100.75", cpc: "0.1103", cpm: "5.0256", ctr: "4.555", reach: null, roas: null });
  });
  it("TikTok: day from stat_time_day, no conversion value invented", () => {
    const t = normalizeTikTokRow({ dimensions: { campaign_id: "1799", stat_time_day: "2026-12-03 00:00:00" }, metrics: { spend: "300.00", impressions: "120000", clicks: "950", conversion: "40", ctr: "0.79", complete_payment_roas: "2.10", reach: "88000" } })!;
    expect(t).toMatchObject({ date: "2026-12-03", spend: "300.00", conversions: "40", conversionValue: null, roas: "2.10", reach: 88000 });
    expect(normalizeTikTokRow({ dimensions: { campaign_id: "1", stat_time_day: "yesterday" } })).toBeNull();
  });
});

describe("alert webhook URL", () => {
  const savedBase = process.env.INTEGRATIONS_TEST_API_BASE;
  beforeEach(() => { delete process.env.INTEGRATIONS_TEST_API_BASE; });
  afterEach(() => { process.env.INTEGRATIONS_TEST_API_BASE = savedBase; });
  it("accepts public https hosts only", () => {
    expect(validateWebhookUrl("https://hooks.slack.com/services/T/B/x").ok).toBe(true);
    expect(validateWebhookUrl("http://hooks.slack.com/x").ok).toBe(false);
    expect(validateWebhookUrl("https://127.0.0.1/x").ok).toBe(false);
    expect(validateWebhookUrl("https://10.0.0.5/x").ok).toBe(false);
    expect(validateWebhookUrl("https://localhost/x").ok).toBe(false);
    expect(validateWebhookUrl("https://metadata.internal/x").ok).toBe(false);
    expect(validateWebhookUrl("https://[::1]/x").ok).toBe(false);
    expect(validateWebhookUrl("https://user:pw@example.com/x").ok).toBe(false);
    expect(validateWebhookUrl("not a url").ok).toBe(false);
  });
});
