"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { NOTIFICATION_KINDS, type NotificationItem } from "./schema";

/** The signed-in person's unread count and latest notifications (RLS limits rows to their own). */
export async function getMyNotifications(limit = 12): Promise<ActionResult<{ unread: number; items: NotificationItem[] }>> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const supabase = await createClient();
    const [{ data, error }, { count }] = await Promise.all([
      supabase.from("notifications").select("id, kind, title, body, link, read_at, created_at")
        .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id)
        .order("created_at", { ascending: false }).limit(Math.min(Math.max(limit, 1), 100)),
      supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).is("read_at", null),
    ]);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    return { ok: true, data: { unread: count ?? 0, items: (data ?? []) as NotificationItem[] } };
  });
}

export async function markNotificationsRead(ids?: string[]): Promise<ActionResult<number>> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const parsed = ids ? z.array(z.uuid()).max(200).parse(ids) : null;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("mark_notifications_read", { p_org: ctx.organization.id, p_ids: parsed });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/settings/notifications");
    return { ok: true, data: (data as number) ?? 0, message: ids ? undefined : "All notifications marked as read" };
  });
}

export async function clearReadNotifications(): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const supabase = await createClient();
    const { error } = await supabase.from("notifications").delete()
      .eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).not("read_at", "is", null);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/settings/notifications");
    return { ok: true, data: undefined, message: "Read notifications cleared" };
  });
}

export async function setNotificationPreference(kind: string, inApp: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const k = z.enum(NOTIFICATION_KINDS).parse(kind);
    const supabase = await createClient();
    const { error } = await supabase.from("notification_preferences").upsert({
      organization_id: ctx.organization.id, user_id: ctx.user.id, kind: k, in_app: z.boolean().parse(inApp), updated_at: new Date().toISOString(),
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/settings/notifications");
    return { ok: true, data: undefined, message: inApp ? "Notifications turned on" : "Notifications turned off" };
  });
}
