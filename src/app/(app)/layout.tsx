import { redirect } from "next/navigation";
import { getAuthState } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { AppShell } from "@/components/layout/app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const state = await getAuthState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "no_organization") redirect("/onboarding");
  const ctx = state.context;
  if (ctx.role === "client") redirect("/portal");

  return (
    <AppShell
      org={{ id: ctx.organization.id, name: ctx.organization.name, tagline: ctx.organization.tagline }}
      orgs={ctx.memberships.map((m) => ({ id: m.organization.id, name: m.organization.name, tagline: m.organization.tagline }))}
      user={{
        name: ctx.profile.full_name,
        email: ctx.user.email,
        avatarUrl: ctx.profile.avatar_url,
        roleLabel: ROLE_LABELS[ctx.role],
      }}
      permissions={ctx.permissions.toArray()}
    >
      {children}
    </AppShell>
  );
}
