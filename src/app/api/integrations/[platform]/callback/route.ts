import { NextResponse, type NextRequest } from "next/server";
import { getAuthState } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeEqual, sha256 } from "@/lib/integrations/crypto";
import { redirectUri } from "@/lib/integrations/config";
import { connectorFor } from "@/lib/integrations";
import { discoverAccounts, saveConnection } from "@/lib/integrations/sync";
import { isPlatform, PlatformError } from "@/lib/integrations/types";

const OAUTH_COOKIE = "aos_oauth_state";

/**
 * OAuth return. The state must match the cookie set by /connect, exist in
 * ad_oauth_states (single use, 10 minutes) and belong to the same user and
 * organization. Errors are passed back as codes, never as platform text.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const finish = (query: string) => {
    const res = NextResponse.redirect(new URL(`/settings/integrations?${query}`, request.url));
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/integrations", maxAge: 0 });
    return res;
  };
  if (!isPlatform(platform)) return finish("error=unknown_platform");

  const q = request.nextUrl.searchParams;
  const stateParam = q.get("state") ?? "";
  const cookie = request.cookies.get(OAUTH_COOKIE)?.value ?? "";
  if (!stateParam || !cookie || !safeEqual(stateParam, cookie)) return finish("error=state_mismatch");

  const auth = await getAuthState();
  if (auth.status !== "ready") return NextResponse.redirect(new URL("/login", request.url));
  const ctx = auth.context;

  const admin = createAdminClient();
  const { data: saved } = await admin.from("ad_oauth_states").delete().eq("state_hash", sha256(stateParam)).select().maybeSingle();
  if (!saved || saved.platform !== platform || saved.user_id !== ctx.user.id || saved.organization_id !== ctx.organization.id
      || new Date(saved.expires_at) < new Date()) {
    return finish("error=state_expired");
  }
  if (!ctx.permissions.has("integrations.manage")) return finish("error=forbidden");
  if (q.get("error")) return finish(`error=denied&platform=${platform}`);

  // Google and Meta send `code`; TikTok sends `auth_code`.
  const code = q.get("code") ?? q.get("auth_code");
  if (!code || code.length > 2048) return finish("error=no_code");

  try {
    const result = await connectorFor(platform).exchangeCode(code, redirectUri(platform));
    const connectionId = await saveConnection({ orgId: ctx.organization.id, userId: ctx.user.id, platform, result });
    const run = await discoverAccounts(connectionId, "manual", ctx.user.id);
    return finish(`connected=${platform}${run.status === "failed" ? "&accounts=failed" : ""}`);
  } catch (err) {
    if (err instanceof PlatformError) {
      console.warn(`[oauth:${platform}]`, err.kind, err.message);
      return finish(`error=${err.kind === "permission" ? "missing_permission" : "exchange_failed"}&platform=${platform}`);
    }
    console.error(`[oauth:${platform}]`, err);
    return finish(`error=exchange_failed&platform=${platform}`);
  }
}
