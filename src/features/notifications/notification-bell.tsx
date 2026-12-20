"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Popover as P } from "radix-ui";
import { Bell, CheckCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { getMyNotifications, markNotificationsRead } from "./actions";
import type { NotificationItem } from "./schema";

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** Bell with unread count. Refreshes when opened and every minute while the tab is visible. */
export function NotificationBell({ allHref, className }: { allHref?: string; className?: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [unread, setUnread] = React.useState(0);
  const [items, setItems] = React.useState<NotificationItem[] | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await getMyNotifications(12);
      if (res.ok) { setUnread(res.data.unread); setItems(res.data.items); }
    } catch { /* offline or signed out: keep the last state */ }
  }, []);

  React.useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  async function openItem(n: NotificationItem) {
    setOpen(false);
    if (!n.read_at) {
      setItems((xs) => xs?.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)) ?? null);
      setUnread((u) => Math.max(0, u - 1));
      void markNotificationsRead([n.id]);
    }
    if (n.link) router.push(n.link);
  }

  async function markAll() {
    setUnread(0);
    setItems((xs) => xs?.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })) ?? null);
    await markNotificationsRead();
  }

  return (
    <P.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) void load(); }}>
      <P.Trigger
        className={cn("relative rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-foreground", className)}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-semibold text-black tabular">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </P.Trigger>
      <P.Portal>
        <P.Content align="start" sideOffset={8} collisionPadding={12}
          className="z-50 w-[min(360px,calc(100vw-24px))] rounded-lg border border-border-strong bg-surface shadow-2xl shadow-black/50">
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={markAll} className="inline-flex items-center gap-1 text-[12px] text-gold hover:underline">
                <CheckCheck className="size-3.5" aria-hidden /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {items === null ? (
              <p className="px-3 py-6 text-center text-[13px] text-muted">Loading…</p>
            ) : items.length === 0 ? (
              <p className="px-3 py-6 text-center text-[13px] text-muted">You&apos;re all caught up.</p>
            ) : (
              <ul className="divide-y divide-border">
                {items.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => openItem(n)} className="flex w-full gap-2.5 px-3 py-2.5 text-left hover:bg-surface-2/60">
                      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-gold")} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-[13px]", n.read_at ? "text-muted" : "font-medium text-foreground")}>{n.title}</span>
                        {n.body && <span className="block truncate text-[12px] text-muted">{n.body}</span>}
                        <span className="block text-[11px] text-subtle">{ago(n.created_at)}{n.read_at ? "" : " · unread"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {allHref && (
            <div className="border-t border-border px-3 py-2 text-center">
              <Link href={allHref} onClick={() => setOpen(false)} className="text-[12px] text-gold hover:underline">All notifications & settings</Link>
            </div>
          )}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
