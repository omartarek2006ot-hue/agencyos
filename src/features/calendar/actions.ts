"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { zonedToUtc } from "@/lib/tz";
import { eventSchema, type EventInput } from "./schema";

type Supa = Awaited<ReturnType<typeof createClient>>;

function revalidateCalendar(projectId?: string | null) {
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  if (projectId) revalidatePath(`/projects/${projectId}`);
}

/** Wall-clock input in the org time zone → stored instants. */
function eventTimes(data: z.output<typeof eventSchema>, tz: string) {
  if (data.allDay) {
    // All-day: local midnight of the first day; the end is local midnight of the
    // last (inclusive) day, so multi-day events span correctly in any zone.
    return {
      starts_at: zonedToUtc(data.date, "00:00", tz).toISOString(),
      ends_at: data.endDate && data.endDate > data.date ? zonedToUtc(data.endDate, "00:00", tz).toISOString() : null,
    };
  }
  const start = zonedToUtc(data.date, data.startTime!, tz);
  const end = data.endTime ? zonedToUtc(data.date, data.endTime, tz) : null;
  return { starts_at: start.toISOString(), ends_at: end && end > start ? end.toISOString() : null };
}

/** Links: a project's client always wins (as for tasks). */
async function resolveLinks(supabase: Supa, ctx: SessionContext, data: z.output<typeof eventSchema>) {
  if (!data.projectId) return { client_id: data.clientId ?? null, project_id: null };
  const { data: project } = await supabase.from("projects").select("client_id")
    .eq("id", data.projectId).eq("organization_id", ctx.organization.id).maybeSingle();
  if (!project) return "The selected project was not found.";
  return { client_id: project.client_id as string, project_id: data.projectId };
}

async function syncAttendees(supabase: Supa, ctx: SessionContext, eventId: string, wanted: string[]): Promise<string | null> {
  const want = Array.from(new Set(wanted));
  const { data: current } = await supabase.from("calendar_event_attendees").select("user_id").eq("event_id", eventId);
  const have = new Set((current ?? []).map((a) => a.user_id as string));
  const add = want.filter((id) => !have.has(id));
  const remove = [...have].filter((id) => !want.includes(id));
  if (add.length) {
    // Only active team members can be newly invited (people already on the event stay).
    const { data: valid } = await supabase.from("organization_members").select("user_id")
      .eq("organization_id", ctx.organization.id).eq("status", "active").neq("role", "client").in("user_id", add);
    const ok = new Set((valid ?? []).map((v) => v.user_id as string));
    if (!add.every((id) => ok.has(id))) return "One of the selected people is not an active team member.";
    const { error } = await supabase.from("calendar_event_attendees")
      .insert(add.map((user_id) => ({ event_id: eventId, user_id, organization_id: ctx.organization.id })));
    if (error) return dbErrorMessage(error);
  }
  if (remove.length) {
    const { error } = await supabase.from("calendar_event_attendees").delete().eq("event_id", eventId).in("user_id", remove);
    if (error) return dbErrorMessage(error);
  }
  return null;
}

export async function saveEvent(id: string | null, input: EventInput): Promise<ActionResult<{ id: string; date: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("calendar.write");
    const eventId = id === null ? null : z.uuid().parse(id);
    const data = eventSchema.parse(input);
    const supabase = await createClient();
    const links = await resolveLinks(supabase, ctx, data);
    if (typeof links === "string") return { ok: false, error: links, fieldErrors: { projectId: [links] } };

    const row = {
      title: data.title,
      type: data.type,
      all_day: data.allDay,
      ...eventTimes(data, ctx.organization.timezone),
      location: data.location ?? null,
      description: data.description ?? null,
      ...links,
    };

    let savedId: string;
    let oldProject: string | null = null;
    if (eventId) {
      const { data: before } = await supabase.from("calendar_events").select("project_id")
        .eq("id", eventId).eq("organization_id", ctx.organization.id).maybeSingle();
      if (!before) return { ok: false, error: "Event not found." };
      oldProject = before.project_id as string | null;
      const { data: rows, error } = await supabase.from("calendar_events").update(row)
        .eq("id", eventId).eq("organization_id", ctx.organization.id).select("id");
      if (error) return { ok: false, error: dbErrorMessage(error) };
      if (!rows?.length) return { ok: false, error: "Event not found." };
      savedId = eventId;
    } else {
      const { data: created, error } = await supabase.from("calendar_events")
        .insert({ organization_id: ctx.organization.id, ...row }).select("id").single();
      if (error) return { ok: false, error: dbErrorMessage(error) };
      savedId = created.id as string;
    }

    const attendeeError = await syncAttendees(supabase, ctx, savedId, data.attendeeIds);
    revalidateCalendar(links.project_id);
    if (oldProject && oldProject !== links.project_id) revalidateCalendar(oldProject);
    const result = { id: savedId, date: data.date };
    if (attendeeError) {
      return { ok: true, data: result, message: `Event saved, but attendees were not updated: ${attendeeError}` };
    }
    return { ok: true, data: result, message: eventId ? "Event updated." : `“${data.title}” added to the calendar.` };
  });
}

export async function deleteEvent(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("calendar.write");
    const eventId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: rows, error } = await supabase.from("calendar_events").delete()
      .eq("id", eventId).eq("organization_id", ctx.organization.id).select("project_id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!rows?.length) return { ok: false, error: "Event not found." };
    revalidateCalendar(rows[0].project_id as string | null);
    return { ok: true, data: undefined, message: "Event deleted." };
  });
}
