export const PLATFORMS = ["meta", "google", "tiktok"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const platformName: Record<Platform, string> = {
  meta: "Meta (Facebook & Instagram)",
  google: "Google Ads",
  tiktok: "TikTok Ads",
};

export function isPlatform(value: string): value is Platform {
  return (PLATFORMS as readonly string[]).includes(value);
}

/** Stored (encrypted) per connection. */
export type TokenSet = {
  accessToken: string;
  refreshToken?: string | null;
  /** When the access token stops working (null = no fixed expiry). */
  accessExpiresAt?: string | null;
};

export type ConnectResult = {
  tokens: TokenSet;
  identity: { id: string; name: string | null };
  scopes: string[];
  /** When the connection as a whole stops working without a reconnect (null = unknown / until revoked). */
  connectionExpiresAt: string | null;
};

export type ExternalAccount = {
  externalId: string;
  name: string;
  currency: string | null;
  timeZone: string | null;
  status: string | null;
  parentId?: string | null;
};

export type ExternalCampaign = {
  externalId: string;
  name: string;
  status: string | null;
  objective: string | null;
};

/**
 * One campaign-day as the platform reported it. Values are strings (decimal
 * safe). A metric the platform does not provide is null, never 0.
 * CTR is a percentage (2.5 = 2.5%) on every platform.
 */
export type DailyMetrics = {
  externalCampaignId: string;
  date: string; // YYYY-MM-DD in the ad account's time zone
  spend: string;
  impressions: number;
  reach: number | null;
  clicks: number;
  conversions: string | null;
  conversionValue: string | null;
  cpc: string | null;
  cpm: string | null;
  ctr: string | null;
  roas: string | null;
  raw: Record<string, unknown>;
};

export type ApiAccount = { externalId: string; currency: string | null; parentId: string | null };

export interface Connector {
  platform: Platform;
  /** Which metrics this platform supplies, for the UI. */
  metrics: { reach: boolean; conversionValue: boolean; roas: boolean };
  /** Longest date range per performance request. */
  maxDaysPerRequest: number;
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<ConnectResult>;
  /** Returns fresh tokens when the access token has expired and can be refreshed. */
  refresh?(tokens: TokenSet): Promise<TokenSet>;
  listAccounts(tokens: TokenSet): Promise<ExternalAccount[]>;
  listCampaigns(tokens: TokenSet, account: ApiAccount): Promise<ExternalCampaign[]>;
  dailyPerformance(tokens: TokenSet, account: ApiAccount, campaignIds: string[], from: string, to: string): Promise<DailyMetrics[]>;
}

export type PlatformErrorKind = "auth" | "revoked" | "rate_limit" | "transient" | "permission" | "invalid" | "config";

export class PlatformError extends Error {
  constructor(
    public kind: PlatformErrorKind,
    message: string,
    public code?: string,
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = "PlatformError";
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "transient";
  }
}
