import { NextResponse, type NextRequest } from "next/server";
import { getAuthState } from "@/lib/auth/context";
import { createAdminClient, hasServiceRole } from "@/lib/supabase/admin";
import { hasEncryptionKey, randomToken, sha256 } from "@/lib/integrations/crypto";
import { missingConfig, redirectUri } from "@/lib/integrations/config";
import { connectorFor } from "@/lib/integrations";
import { isPlatform } from "@/lib/integrations/types";

const OAUTH_COOKIE = "aos_oauth_state";

/** Starts the OAuth flow: records a one-time state and sends the user to the platform. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const back = (error: string) => NextResponse.redirect(new URL(`/settings/integrations?error=${error}`, request.url));
  if (!isPlatform(platform)) return back("unknown_platform");
  const state = await getAuthState();
  if (state.status !== "ready") return NextResponse.redirect(new URL("/login", request.url));
  if (!state.context.permissions.has("integrations.manage")) return back("forbidden");
  if (missingConfig(platform).length || !hasEncryptionKey() || !hasServiceRole()) return back("not_configured");

  const value = randomToken();
  const { error } = await createAdminClient().from("ad_oauth_states").insert({
    state_hash: sha256(value), organization_id: state.context.organization.id, user_id: state.context.user.id, platform,
  });
  if (error) return back("state_failed");

  const response = NextResponse.redirect(connectorFor(platform).authorizeUrl(value, redirectUri(platform)));
  response.cookies.set(OAUTH_COOKIE, value, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/integrations", maxAge: 600,
  });
  return response;
}
