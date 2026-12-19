import "server-only";
import { addDays, format } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { todayInTz } from "@/lib/tz";
import { ilikeTerm, one, pageParam, pick, rangeFor, sortParam, uuidParam, PAGE_SIZE, type SearchParams } from "@/lib/list-params";
import { PRIORITIES } from "@/features/projects/schema";
import { DUE_FILTERS, TASK_SORTS, TASK_STATUSES } from "./schema";

export const TASK_VIEWS = ["list", "board", "calendar"] as const;

export function parseTaskParams(params: SearchParams) {
  const assignee = one(params, "assignee");
  return {
    view: pick(params, "view", TASK_VIEWS) ?? "list",
    q: one(params, "q"),
    status: pick(params, "status", [...TASK_STATUSES, "open"] as const),
    priority: pick(params, "priority", PRIORITIES),
    assignee: assignee === "me" || assignee === "none" ? assignee : uuidParam(params, "assignee"),
    project: uuidParam(params, "project"),
    client: uuidParam(params, "client"),
    due: pick(params, "due", DUE_FILTERS),
    month: (() => {
      const m = one(params, "month");
      return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : undefined;
    })(),
    page: pageParam(params),
    ...sortParam(params, TASK_SORTS, { sort: "due_date", dir: "asc" }),
  };
}
export type TaskParams = ReturnType<typeof parseTaskParams>;

export type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  project_id: string | null;
  client_id: string | null;
  assignee_id: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  due_date: string | null;
  estimated_hours: number | null;
  position: number;
  completed_at: string | null;
  project: { id: string; name: string } | null;
  client: { id: string; name: string } | null;
  assignee: { id: string; full_name: string; avatar_url: string | null } | null;
  comments: { count: number }[];
  attachments: { count: number }[];
};

const TASK_SELECT = `id, title, description, status, priority, start_date, due_date, estimated_hours, position, completed_at,
  project_id, client_id, assignee_id,
  project:projects(id, name), client:clients(id, name),
  assignee:profiles!tasks_assignee_id_fkey(id, full_name, avatar_url),
  comments(count), attachments(count)`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { eq: any; neq: any; in: any; is: any; lt: any; lte: any; gte: any; ilike: any; not: any }>(
  query: Q, ctx: SessionContext, p: TaskParams, today: string,
): Q {
  let q = query;
  if (p.q) q = q.ilike("title", ilikeTerm(p.q));
  if (p.status === "open") q = q.neq("status", "completed");
  else if (p.status) q = q.eq("status", p.status);
  if (p.priority) q = q.eq("priority", p.priority);
  if (p.assignee === "me") q = q.eq("assignee_id", ctx.user.id);
  else if (p.assignee === "none") q = q.is("assignee_id", null);
  else if (p.assignee) q = q.eq("assignee_id", p.assignee);
  if (p.project) q = q.eq("project_id", p.project);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.due === "overdue") q = q.lt("due_date", today).neq("status", "completed");
  if (p.due === "today") q = q.eq("due_date", today);
  if (p.due === "week") q = q.gte("due_date", today).lte("due_date", format(addDays(new Date(`${today}T12:00:00`), 6), "yyyy-MM-dd"));
  if (p.due === "none") q = q.is("due_date", null);
  return q;
}

function todayFor(ctx: SessionContext) {
  return format(todayInTz(ctx.organization.timezone), "yyyy-MM-dd");
}

export async function listTasks(ctx: SessionContext, p: TaskParams) {
  const supabase = await createClient();
  const today = todayFor(ctx);
  const base = supabase.from("tasks").select(TASK_SELECT, { count: "exact" }).eq("organization_id", ctx.organization.id);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await applyFilters(base, ctx, p, today)
    .order(p.sort, { ascending: p.dir === "asc", nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throw new Error(`Could not load tasks: ${error.message}`);
  return { rows: (data ?? []) as unknown as TaskRow[], total: count ?? 0, pageSize: PAGE_SIZE, today };
}

export const BOARD_LIMIT = 300;

/** Kanban: every matching task, ordered by position within each column. */
export async function boardTasks(ctx: SessionContext, p: TaskParams) {
  const supabase = await createClient();
  const today = todayFor(ctx);
  const base = supabase.from("tasks").select(TASK_SELECT, { count: "exact" }).eq("organization_id", ctx.organization.id);
  let q = applyFilters(base, ctx, { ...p, status: undefined }, today);
  // Completed column shows recent work only, so the board stays fast.
  q = q.or(`status.neq.completed,completed_at.gte.${format(addDays(new Date(`${today}T12:00:00`), -30), "yyyy-MM-dd")}`);
  const { data, count, error } = await q.order("position").order("created_at").limit(BOARD_LIMIT);
  if (error) throw new Error(`Could not load tasks: ${error.message}`);
  return { rows: (data ?? []) as unknown as TaskRow[], total: count ?? 0, today };
}

/** Calendar: tasks due within [from, to]. */
export async function calendarTasks(ctx: SessionContext, p: TaskParams, from: string, to: string) {
  const supabase = await createClient();
  const today = todayFor(ctx);
  const base = supabase.from("tasks").select(TASK_SELECT).eq("organization_id", ctx.organization.id);
  const { data, error } = await applyFilters(base, ctx, { ...p, due: undefined }, today)
    .gte("due_date", from)
    .lte("due_date", to)
    .order("due_date")
    .order("priority", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Could not load tasks: ${error.message}`);
  return { rows: (data ?? []) as unknown as TaskRow[], today };
}

export type TaskRecord = TaskRow & {
  created_at: string;
  updated_at: string;
  creator: { full_name: string } | null;
};

export async function getTask(ctx: SessionContext, id: string): Promise<TaskRecord | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select(`${TASK_SELECT}, created_at, updated_at, creator:profiles!tasks_created_by_fkey(full_name)`)
    .eq("id", id)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load task: ${error.message}`);
  return data as unknown as TaskRecord | null;
}

/** Tasks of one project (project page). */
export async function projectTasks(ctx: SessionContext, projectId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_SELECT)
    .eq("organization_id", ctx.organization.id)
    .eq("project_id", projectId)
    .order("status")
    .order("due_date", { nullsFirst: false })
    .limit(500);
  if (error) throw new Error(`Could not load tasks: ${error.message}`);
  return (data ?? []) as unknown as TaskRow[];
}
