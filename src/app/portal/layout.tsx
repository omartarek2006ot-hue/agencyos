import type { Metadata } from "next";
import { LogOut } from "lucide-react";
import { signOut } from "@/features/auth/actions";
import { Button } from "@/components/ui/button";
import { requirePortal } from "@/features/portal/queries";
import { PortalNav } from "@/features/portal/portal-nav";
import { NotificationBell } from "@/features/notifications/notification-bell";

export const metadata: Metadata = { title: { template: "%s · Client portal", default: "Client portal" } };

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { ctx, summary } = await requirePortal();
  return (
    <div className="min-h-screen">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 pt-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium tracking-[0.16em] text-gold uppercase">{ctx.organization.name} · Client portal</p>
              <p className="mt-0.5 truncate text-lg font-semibold">{summary.client.name}</p>
            </div>
            <div className="flex items-center gap-3">
              <NotificationBell />
              <span className="hidden text-xs text-muted sm:inline">{ctx.profile.full_name || ctx.user.email}</span>
              <form action={signOut}>
                <Button variant="secondary" size="sm" type="submit"><LogOut /> Sign out</Button>
              </form>
            </div>
          </div>
          <PortalNav pending={summary.pending_approvals} />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
