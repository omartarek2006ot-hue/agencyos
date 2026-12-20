"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRunAction } from "@/components/shared/action-form";
import { clearReadNotifications, markNotificationsRead, setNotificationPreference } from "./actions";
import { NOTIFICATION_LABEL, type NotificationKind } from "./schema";

export function PreferenceToggle({ kind, on }: { kind: NotificationKind; on: boolean }) {
  const { run, busy } = useRunAction();
  const [value, setValue] = React.useState(on);
  const [prev, setPrev] = React.useState(on);
  if (on !== prev) { setPrev(on); setValue(on); }
  const meta = NOTIFICATION_LABEL[kind];
  return (
    <label className="flex cursor-pointer items-start gap-3 px-4 py-3">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-gold)]" checked={value} disabled={busy !== null}
        onChange={async (e) => {
          const next = e.target.checked;
          setValue(next);
          const r = await run("pref", () => setNotificationPreference(kind, next));
          if (!r.ok) setValue(!next);
        }} />
      <span>
        <span className="block text-[13px] font-medium">{meta.label}</span>
        <span className="block text-[12px] text-muted">{meta.description}</span>
      </span>
    </label>
  );
}

export function NotificationListActions({ unread, read }: { unread: number; read: number }) {
  const { run, busy } = useRunAction();
  return (
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" disabled={!unread || busy !== null} loading={busy === "all"} onClick={() => run("all", () => markNotificationsRead())}>
        <CheckCheck /> Mark all read
      </Button>
      <Button size="sm" variant="ghost" disabled={!read || busy !== null} loading={busy === "clear"} onClick={() => run("clear", () => clearReadNotifications())}>
        <Trash2 /> Clear read
      </Button>
    </div>
  );
}

export function OpenNotification({ id, link, unread, children }: { id: string; link: string | null; unread: boolean; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <button type="button" className="block w-full text-left"
      onClick={async () => {
        if (unread) await markNotificationsRead([id]);
        if (link) router.push(link); else router.refresh();
      }}>
      {children}
    </button>
  );
}
