import type { Metadata } from "next";
import { BellOff } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatInTz } from "@/lib/tz";
import { NOTIFICATION_KINDS, NOTIFICATION_LABEL, type NotificationItem } from "@/features/notifications/schema";
import { NotificationListActions, OpenNotification, PreferenceToggle } from "@/features/notifications/notification-settings";

export const metadata: Metadata = { title: "Notifications" };

export default async function SettingsNotificationsPage() {
  const ctx = await requireContext();
  const supabase = await createClient();
  const [{ data: items }, { data: prefs }] = await Promise.all([
    supabase.from("notifications").select("id, kind, title, body, link, read_at, created_at")
      .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("notification_preferences").select("kind, in_app").eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id),
  ]);
  const list = (items ?? []) as NotificationItem[];
  const off = new Set((prefs ?? []).filter((p) => !p.in_app).map((p) => p.kind));
  const unread = list.filter((n) => !n.read_at).length;
  const tz = ctx.organization.timezone;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Settings" title="Notifications" description="In-app notifications for you in this organization. Choose which kinds you receive." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader className="items-center">
            <div>
              <CardTitle>Recent</CardTitle>
              <CardDescription>{unread ? `${unread} unread` : "All read"} · the latest 100 are kept here.</CardDescription>
            </div>
            <NotificationListActions unread={unread} read={list.length - unread} />
          </CardHeader>
          <CardContent className="p-0">
            {list.length === 0 ? (
              <EmptyState compact icon={BellOff} title="No notifications" description="Task assignments, approvals, payments and alerts will appear here." />
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {list.map((n) => (
                  <li key={n.id} className="hover:bg-surface-2/50">
                    <OpenNotification id={n.id} link={n.link} unread={!n.read_at}>
                      <span className="flex gap-3 px-4 py-3">
                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-gold")} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block text-[13px]", n.read_at ? "text-muted" : "font-medium")}>{n.title}</span>
                          {n.body && <span className="block text-[12px] text-muted">{n.body}</span>}
                          <span className="block text-[11px] text-subtle">{NOTIFICATION_LABEL[n.kind]?.label} · {formatInTz(n.created_at, tz, "datetime")}</span>
                        </span>
                      </span>
                    </OpenNotification>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardHeader className="flex-col gap-1">
            <CardTitle>What to notify me about</CardTitle>
            <CardDescription>You only receive kinds that apply to your role.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {NOTIFICATION_KINDS.map((k) => <PreferenceToggle key={k} kind={k} on={!off.has(k)} />)}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
