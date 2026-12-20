import "server-only";
import type { Platform } from "./types";

/**
 * Platform app credentials (server-only environment variables). A platform is
 * "configured" only when every required variable is set; until then its
 * Connect button is disabled and says what is missing.
 */
const REQUIRED: Record<Platform, string[]> = {
  meta: ["META_APP_ID", "META_APP_SECRET"],
  google: ["GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"],
  tiktok: ["TIKTOK_APP_ID", "TIKTOK_APP_SECRET"],
};

export function missingConfig(platform: Platform): string[] {
  return REQUIRED[platform].filter((name) => !process.env[name]);
}

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export const versions = {
  meta: () => process.env.META_GRAPH_VERSION || "v26.0",
  google: () => process.env.GOOGLE_ADS_API_VERSION || "v26",
  tiktok: () => "v1.3",
};

/**
 * Test hook: INTEGRATIONS_TEST_API_BASE points every platform endpoint at a
 * local simulator (tests/e2e/fake-ad-platforms.mjs). Ignored in production
 * unless INTEGRATIONS_ALLOW_TEST_API=true is also set (used only to run the
 * end-to-end suite against a production build).
 */
export function testApiBase(): string | null {
  const base = process.env.INTEGRATIONS_TEST_API_BASE;
  if (!base) return null;
  if (process.env.NODE_ENV === "production" && process.env.INTEGRATIONS_ALLOW_TEST_API !== "true") return null;
  return base.replace(/\/$/, "");
}

export const endpoints = {
  metaDialog: () => `${testApiBase() ? `${testApiBase()}/meta` : "https://www.facebook.com"}/${versions.meta()}/dialog/oauth`,
  metaGraph: () => `${testApiBase() ? `${testApiBase()}/meta/graph` : "https://graph.facebook.com"}/${versions.meta()}`,
  googleAuthorize: () => (testApiBase() ? `${testApiBase()}/google/auth` : "https://accounts.google.com/o/oauth2/v2/auth"),
  googleToken: () => (testApiBase() ? `${testApiBase()}/google/token` : "https://oauth2.googleapis.com/token"),
  googleUserinfo: () => (testApiBase() ? `${testApiBase()}/google/userinfo` : "https://openidconnect.googleapis.com/v1/userinfo"),
  googleAds: () => `${testApiBase() ? `${testApiBase()}/google/ads` : "https://googleads.googleapis.com"}/${versions.google()}`,
  tiktokAuthorize: () => (testApiBase() ? `${testApiBase()}/tiktok/auth` : "https://business-api.tiktok.com/portal/auth"),
  tiktokApi: () => `${testApiBase() ? `${testApiBase()}/tiktok` : "https://business-api.tiktok.com"}/open_api/${versions.tiktok()}`,
};

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function redirectUri(platform: Platform): string {
  return `${appUrl()}/api/integrations/${platform}/callback`;
}
