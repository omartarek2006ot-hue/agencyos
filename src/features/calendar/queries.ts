import "server-only";
import { addDays, format, parseISO } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { isoDateInTz, minutesInTz, zonedToUtc } from "@/lib/tz";
import { one, pick, uuidParam, type SearchParams } from "@/lib/list-params";
import { CAL_VIEWS, anchorDate, rangeFor, type CalItem } from "./calendar-utils";
import { CAL_LAYERS, EVENT_TYPES, EVENT_TYPE_LABELS, type EventType } from "./schema";

export function parseCalendarParams(params: SearchParams, today: string) {
  return {
    view: pick(params, "view", CAL_VIEWS) ?? "month",
    date: anchorDate(one(params, "date"), today),
    show: pick(params, "show", CAL_LAYERS),
    type: pick(params, "type", EVENT_TYPES),
    mine: one(params, "mine") === "1",
    event: uuidParam(params, "event"),
  };
}
export type CalendarParams = ReturnType<typeof parseCalendarParams>;

export type CalendarEvent = {
  id: string;
  title: string;
  type: EventType;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  creator: { full_name: string } | null;
  created_by: string | null;
  attendees: { user_id: string; profile: { full_name: string; avatar_url: string | null } | null }[];
};

const EVENT_TONE: Record<EventType, CalItem["tone"]> = {
  meeting: "info",
  deadline: "danger",
  campaign_launch: "gold",
  photo_session: "warning",
  video_production: "warning",
  content_publishing: "success",
  client_approval: "gold",
  other: "neutral",
};

export function eventTone(type: EventType) {
  return EVENT_TONE[type];
}

const OPEN_PROJECT = ["planning", "active", "on_hold", "completed"];

/**
 * Everything on the calendar between two days (org time zone): events, task
 * deadlines, project/campaign deadlines and campaign launches. Each source is
 * only read when the user may see it; RLS applies to every query regardless.
 */
export async function calendarItems(ctx: SessionContext, p: CalendarParams, eventHref: (id: string) => string) {
  const tz = ctx.organization.timezone;
  const { from, to } = rangeFor(p.view, p.date);
  const fromUtc = zonedToUtc(from, "00:00", tz).toISOString();
  const toUtc = zonedToUtc(format(addDays(parseISO(to), 1), "yyyy-MM-dd"), "00:00", tz).toISOString();
  const supabase = await createClient();
  const org = ctx.organization.id;
  const wants = (layer: (typeof CAL_LAYERS)[number]) => !p.show || p.show === layer;
  const can = {
    events: ctx.permissions.has("calendar.read") && wants("events"),
    tasks: ctx.permissions.has("tasks.read") && wants("tasks") && !p.type,
    projects: ctx.permissions.has("projects.read") && wants("projects") && !p.type,
    studio: ctx.permissions.has("creative.read") && wants("studio")
      && (!p.type || ["content_publishing", "photo_session", "video_production", "client_approval"].includes(p.type)),
  };
  const studioWants = (t: EventType) => !p.type || p.type === t;

  const myProjects = p.mine && can.projects
    ? supabase.from("project_members").select("project_id").eq("organization_id", org).eq("user_id", ctx.user.id)
    : Promise.resolve({ data: [] as { project_id: string }[] });

  const none = Promise.resolve({ data: [], error: null });
  const [content, production, approvals] = await Promise.all([
    can.studio && studioWants("content_publishing")
      ? (() => {
          let q = supabase.from("content_items").select("id, title, platform, status, publish_date, publish_time, assignee_id, client:clients(name)")
            .eq("organization_id", org).gte("publish_date", from).lte("publish_date", to).neq("status", "cancelled");
          if (p.mine) q = q.eq("assignee_id", ctx.user.id);
          return q.order("publish_date").limit(1000);
        })()
      : none,
    can.studio && (studioWants("photo_session") || studioWants("video_production"))
      ? (() => {
          let q = supabase.from("production_jobs").select("id, title, kind, stage, starts_at, ends_at, all_day, location, lead_id, client:clients(name), crew:production_assignments(user_id)")
            .eq("organization_id", org).neq("stage", "cancelled").gte("starts_at", fromUtc).lt("starts_at", toUtc);
          if (p.type === "photo_session") q = q.eq("kind", "photography");
          if (p.type === "video_production") q = q.eq("kind", "videography");
          return q.order("starts_at").limit(1000);
        })()
      : none,
    can.studio && studioWants("client_approval")
      ? supabase.from("approval_requests").select("id, title, status, due_date, audience, submitted_by, client:clients(name)")
          .eq("organization_id", org).eq("status", "pending").gte("due_date", from).lte("due_date", to).limit(1000)
      : none,
  ]);
  for (const r of [content, production, approvals]) if (r.error) throw new Error(`Could not load the calendar: ${r.error.message}`);

  const [events, tasks, projects, mine] = await Promise.all([
    can.events
      ? (() => {
          let q = supabase.from("calendar_events")
            .select(`id, title, type, description, location, starts_at, ends_at, all_day, created_by,
              client:clients(id, name), project:projects(id, name), creator:profiles!calendar_events_created_by_fkey(full_name),
              attendees:calendar_event_attendees(user_id, profile:profiles(full_name, avatar_url))`)
            .eq("organization_id", org)
            .lt("starts_at", toUtc)
            .or(`ends_at.gte.${fromUtc},and(ends_at.is.null,starts_at.gte.${fromUtc})`);
          if (p.type) q = q.eq("type", p.type);
          return q.order("starts_at").limit(1000);
        })()
      : Promise.resolve({ data: [], error: null }),
    can.tasks
      ? (() => {
          let q = supabase.from("tasks").select("id, title, status, priority, due_date, project:projects(name), client:clients(name)")
            .eq("organization_id", org).gte("due_date", from).lte("due_date", to);
          if (p.mine) q = q.eq("assignee_id", ctx.user.id);
          return q.order("due_date").limit(1000);
        })()
      : Promise.resolve({ data: [], error: null }),
    can.projects
      ? supabase.from("projects").select("id, name, kind, status, start_date, end_date, owner_id, client:clients(name)")
          .eq("organization_id", org).in("status", OPEN_PROJECT)
          .or(`and(end_date.gte.${from},end_date.lte.${to}),and(kind.eq.campaign,start_date.gte.${from},start_date.lte.${to})`)
          .limit(1000)
      : Promise.resolve({ data: [], error: null }),
    myProjects,
  ]);
  for (const r of [events, tasks, projects]) if (r.error) throw new Error(`Could not load the calendar: ${r.error.message}`);

  const today = isoDateInTz(new Date(), tz);
  const items: CalItem[] = [];
  let eventRows = (events.data ?? []) as unknown as CalendarEvent[];
  if (p.mine) eventRows = eventRows.filter((e) => e.created_by === ctx.user.id || e.attendees.some((a) => a.user_id === ctx.user.id));

  for (const e of eventRows) {
    const startDay = isoDateInTz(e.starts_at, tz);
    const endDay = e.ends_at ? isoDateInTz(e.all_day ? e.ends_at : new Date(new Date(e.ends_at).getTime() - 1), tz) : startDay;
    items.push({
      id: e.id,
      date: startDay,
      endDate: endDay > startDay ? endDay : undefined,
      startMin: e.all_day ? null : minutesInTz(e.starts_at, tz),
      endMin: e.all_day || !e.ends_at ? null : endDay > startDay ? 24 * 60 : minutesInTz(e.ends_at, tz),
      title: e.title,
      subtitle: [EVENT_TYPE_LABELS[e.type], e.client?.name, e.location].filter(Boolean).join(" · "),
      href: eventHref(e.id),
      kind: e.type,
      tone: EVENT_TONE[e.type],
    });
  }

  type TaskRow = { id: string; title: string; status: string; priority: string; due_date: string; project: { name: string } | null; client: { name: string } | null };
  for (const t of (tasks.data ?? []) as unknown as TaskRow[]) {
    const done = t.status === "completed";
    items.push({
      id: `task-${t.id}`,
      date: t.due_date,
      startMin: null,
      endMin: null,
      title: t.title,
      subtitle: ["Task deadline", t.project?.name ?? t.client?.name].filter(Boolean).join(" · "),
      href: `/tasks/${t.id}`,
      kind: "task",
      tone: done ? "success" : t.due_date < today || t.status === "blocked" ? "danger" : "neutral",
      done,
    });
  }

  type ProjectRow = { id: string; name: string; kind: string; status: string; start_date: string | null; end_date: string | null; owner_id: string | null; client: { name: string } | null };
  const mineIds = new Set(((mine.data ?? []) as { project_id: string }[]).map((m) => m.project_id));
  for (const pr of (projects.data ?? []) as unknown as ProjectRow[]) {
    if (p.mine && pr.owner_id !== ctx.user.id && !mineIds.has(pr.id)) continue;
    const noun = pr.kind === "campaign" ? "Campaign" : "Project";
    if (pr.kind === "campaign" && pr.start_date && pr.start_date >= from && pr.start_date <= to) {
      items.push({
        id: `launch-${pr.id}`, date: pr.start_date, startMin: null, endMin: null,
        title: `Launch: ${pr.name}`, subtitle: ["Campaign launch", pr.client?.name].filter(Boolean).join(" · "),
        href: `/projects/${pr.id}`, kind: "launch", tone: "gold",
      });
    }
    if (pr.end_date && pr.end_date >= from && pr.end_date <= to) {
      const done = pr.status === "completed";
      items.push({
        id: `due-${pr.id}`, date: pr.end_date, startMin: null, endMin: null,
        title: `${noun} due: ${pr.name}`, subtitle: [`${noun} deadline`, pr.client?.name].filter(Boolean).join(" · "),
        href: `/projects/${pr.id}`, kind: "project_due", tone: done ? "success" : pr.end_date < today ? "danger" : "warning", done,
      });
    }
  }

  type ContentRow = { id: string; title: string; platform: string; status: string; publish_date: string; publish_time: string | null; client: { name: string } | null };
  for (const c of (content.data ?? []) as unknown as ContentRow[]) {
    const start = c.publish_time ? Number(c.publish_time.slice(0, 2)) * 60 + Number(c.publish_time.slice(3, 5)) : null;
    items.push({
      id: `content-${c.id}`, date: c.publish_date, startMin: start, endMin: start === null ? null : Math.min(start + 30, 24 * 60),
      title: c.title, subtitle: ["Content publishing", c.client?.name, c.status.replace(/_/g, " ")].filter(Boolean).join(" · "),
      href: `/studio/content?month=${c.publish_date.slice(0, 7)}&item=${c.id}`, kind: "content_publishing",
      tone: EVENT_TONE.content_publishing, done: c.status === "published",
    });
  }

  type JobRow = { id: string; title: string; kind: string; stage: string; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null; lead_id: string | null; client: { name: string } | null; crew: { user_id: string }[] };
  for (const j of (production.data ?? []) as unknown as JobRow[]) {
    if (p.mine && j.lead_id !== ctx.user.id && !j.crew.some((c) => c.user_id === ctx.user.id)) continue;
    const kind: EventType = j.kind === "videography" ? "video_production" : "photo_session";
    items.push({
      id: `job-${j.id}`, date: isoDateInTz(j.starts_at, tz),
      startMin: j.all_day ? null : minutesInTz(j.starts_at, tz),
      endMin: j.all_day || !j.ends_at ? null : minutesInTz(j.ends_at, tz),
      title: j.title, subtitle: [j.kind === "photography" ? "Photo session" : j.kind === "videography" ? "Video shoot" : "Production", j.client?.name, j.location].filter(Boolean).join(" · "),
      href: `/studio/production/${j.id}`, kind, tone: EVENT_TONE[kind], done: j.stage === "delivered",
    });
  }

  type ApprovalDue = { id: string; title: string; due_date: string; audience: string; submitted_by: string | null; client: { name: string } | null };
  for (const a of (approvals.data ?? []) as unknown as ApprovalDue[]) {
    if (p.mine && a.submitted_by !== ctx.user.id) continue;
    items.push({
      id: `approval-${a.id}`, date: a.due_date, startMin: null, endMin: null,
      title: `Approval: ${a.title}`, subtitle: [a.audience === "client" ? "Client approval due" : "Internal review due", a.client?.name].filter(Boolean).join(" · "),
      href: `/studio/approvals/${a.id}`, kind: "client_approval", tone: a.due_date < today ? "danger" : EVENT_TONE.client_approval,
    });
  }

  return { items, events: eventRows, from, to, today, can };
}

/** One event (for ?event= when it is outside the visible range). */
export async function getEvent(ctx: SessionContext, id: string): Promise<CalendarEvent | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("calendar_events")
    .select(`id, title, type, description, location, starts_at, ends_at, all_day, created_by,
      client:clients(id, name), project:projects(id, name), creator:profiles!calendar_events_created_by_fkey(full_name),
      attendees:calendar_event_attendees(user_id, profile:profiles(full_name, avatar_url))`)
    .eq("organization_id", ctx.organization.id).eq("id", id).maybeSingle();
  return data as unknown as CalendarEvent | null;
}
