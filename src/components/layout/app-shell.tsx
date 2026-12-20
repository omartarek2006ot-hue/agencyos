"use client";

import * as React from "react";
import { Dialog as P } from "radix-ui";
import { Menu, X } from "lucide-react";
import { BrandMark, SidebarNav } from "./sidebar";
import { UserMenu } from "./user-menu";
import { visibleNavigation } from "./nav-config";
import { NotificationBell } from "@/features/notifications/notification-bell";

export type ShellUser = { name: string; email: string; avatarUrl: string | null; roleLabel: string };
export type ShellOrg = { id: string; name: string; tagline: string | null };

export function AppShell({
  org,
  orgs,
  user,
  permissions,
  children,
}: {
  org: ShellOrg;
  orgs: ShellOrg[];
  user: ShellUser;
  permissions: string[];
  children: React.ReactNode;
}) {
  const sections = React.useMemo(() => visibleNavigation(permissions), [permissions]);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  return (
    <div className="flex min-h-screen">
      {/* Desktop / tablet sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-14 items-center justify-between gap-2 border-b border-border px-4">
          <BrandMark orgName={org.name} tagline={org.tagline} />
          <NotificationBell allHref="/settings/notifications" />
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <SidebarNav sections={sections} />
        </div>
        <div className="border-t border-border p-2">
          <UserMenu user={user} org={org} orgs={orgs} />
        </div>
      </aside>

      {/* Mobile drawer */}
      <P.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <P.Portal>
          <P.Overlay className="fixed inset-0 z-40 bg-black/70 lg:hidden" />
          <P.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-border bg-surface lg:hidden">
            <P.Title className="sr-only">Navigation</P.Title>
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <BrandMark orgName={org.name} />
              <P.Close className="rounded-md p-1.5 text-muted hover:bg-surface-2" aria-label="Close navigation">
                <X className="size-4" />
              </P.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">
              <SidebarNav sections={sections} onNavigate={() => setMobileOpen(false)} />
            </div>
            <div className="border-t border-border p-2">
              <UserMenu user={user} org={org} orgs={orgs} />
            </div>
          </P.Content>
        </P.Portal>
      </P.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-foreground"
            aria-label="Open navigation"
          >
            <Menu className="size-5" />
          </button>
          <BrandMark orgName={org.name} />
          <NotificationBell allHref="/settings/notifications" className="ml-auto" />
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
