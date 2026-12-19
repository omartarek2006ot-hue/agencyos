import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PermissionSet, type AppRole, type Permission } from "./permissions";

export const ORG_COOKIE = "aos_org";

export type OrgSummary = {
  id: string;
  name: string;
  slug: string;
  tagline: string | null;
  logo_url: string | null;
  base_currency: string;
  timezone: string;
};

export type SessionContext = {
  user: { id: string; email: string };
  profile: { full_name: string; avatar_url: string | null; email: string };
  organization: OrgSummary;
  memberships: { organization: OrgSummary; role: AppRole }[];
  role: AppRole;
  permissions: PermissionSet;
};

type AuthState =
  | { status: "anonymous" }
  | { status: "no_organization"; user: { id: string; email: string } }
  | { status: "ready"; context: SessionContext };

/** Resolves the signed-in user, their active organization and permissions. Memoized per request. */
export const getAuthState = cache(async (): Promise<AuthState> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { status: "anonymous" };
  const user = { id: auth.user.id, email: auth.user.email ?? "" };

  const { data: rows, error } = await supabase
    .from("organization_members")
    .select("role, organization:organizations(id, name, slug, tagline, logo_url, base_currency, timezone)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("joined_at", { ascending: true });
  if (error) throw new Error(`Could not load memberships: ${error.message}`);

  const memberships = (rows ?? [])
    .filter((r) => r.organization)
    .map((r) => ({ role: r.role as AppRole, organization: r.organization as unknown as OrgSummary }));
  if (memberships.length === 0) return { status: "no_organization", user };

  const preferred = (await cookies()).get(ORG_COOKIE)?.value;
  const active = memberships.find((m) => m.organization.id === preferred) ?? memberships[0];

  const [{ data: perms, error: permError }, { data: profile }] = await Promise.all([
    supabase.rpc("my_permissions", { org: active.organization.id }),
    supabase.from("profiles").select("full_name, avatar_url, email").eq("id", user.id).single(),
  ]);
  if (permError) throw new Error(`Could not load permissions: ${permError.message}`);

  return {
    status: "ready",
    context: {
      user,
      profile: profile ?? { full_name: "", avatar_url: null, email: user.email },
      organization: active.organization,
      memberships,
      role: active.role,
      permissions: new PermissionSet((perms ?? []) as string[]),
    },
  };
});

/** For pages: redirects when not signed in / not onboarded / lacking permission. */
export async function requireContext(permission?: Permission): Promise<SessionContext> {
  const state = await getAuthState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "no_organization") redirect("/onboarding");
  if (permission && !state.context.permissions.has(permission)) redirect("/forbidden");
  return state.context;
}

export class AuthorizationError extends Error {
  constructor(message = "You do not have permission to perform this action.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

/** For server actions: throws instead of redirecting. */
export async function requirePermission(...required: Permission[]): Promise<SessionContext> {
  const state = await getAuthState();
  if (state.status !== "ready") throw new AuthorizationError("Your session has expired. Please sign in again.");
  if (!state.context.permissions.all(...required)) throw new AuthorizationError();
  return state.context;
}
