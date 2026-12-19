import "server-only";
import { addDays, format } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { ROLES, type AppRole } from "@/lib/auth/permissions";
import { todayInTz } from "@/lib/tz";
import { one, pick, sortParam, type SearchParams } from "@/lib/list-params";
import { EMPLOYMENT_TYPES } from "@/features/settings/schema";
import { AVAILABILITY, TEAM_SORTS } from "./schema";

const STAFF_ROLES = ROLES.filter((r) => r !== "client");
const OPEN_PROJECT = ["planning", "active", "on_hold"];

export type TeamMember = {
  id: string;
  user_id: string;
  role: AppRole;
  status: "active" | "suspended";
  job_title: string | null;
  department: string | null;
  employment_type: string;
  weekly_capacity_hours: number;
  availability: string;
  availability_note: string | null;
  available_from: string | null;
  joined_at: string;
  profile: { full_name: string; email: string; phone: string | null; avatar_url: string | null } | null;
};

export type Workload = {
  openTasks: number;
  overdue: number;
  dueSoonHours: number;
  unestimated: number;
  activeProjects: number;
  /** Percentage of weekly capacity, or null when capacity is 0. */
  loadPct: number | null;
};

const MEMBER_SELECT = `id, user_id, role, status, job_title, department, employment_type, weekly_capacity_hours,
  availability, availability_note, available_from, joined_at,
  profile:profiles(full_name, email, phone, avatar_url)`;

export function parseTeamParams(params: SearchParams) {
  return {
    q: one(params, "q"),
    department: one(params, "department")?.slice(0, 120),
    role: pick(params, "role", STAFF_ROLES),
    availability: pick(params, "availability", AVAILABILITY),
    type: pick(params, "type", EMPLOYMENT_TYPES),
    suspended: one(params, "suspended") === "1",
    ...sortParam(params, TEAM_SORTS, { sort: "name", dir: "asc" }),
  };
}
export type TeamParams = ReturnType<typeof parseTeamParams>;

function todayFor(ctx: SessionContext) {
  return format(todayInTz(ctx.organization.timezone), "yyyy-MM-dd");
}

/**
 * Workload per person: open tasks, overdue tasks, and the estimated hours of
 * open tasks due within 7 days (overdue included) against weekly capacity.
 */
async function workloads(ctx: SessionContext, userIds: string[], today: string) {
  const out = new Map<string, Workload>();
  for (const id of userIds) out.set(id, { openTasks: 0, overdue: 0, dueSoonHours: 0, unestimated: 0, activeProjects: 0, loadPct: null });
  if (!userIds.length) return out;
  const supabase = await createClient();
  const horizon = format(addDays(new Date(`${today}T12:00:00Z`), 7), "yyyy-MM-dd");
  const [tasks, projects] = await Promise.all([
    ctx.permissions.has("tasks.read")
      ? supabase.from("tasks").select("assignee_id, due_date, estimated_hours")
          .eq("organization_id", ctx.organization.id).neq("status", "completed").in("assignee_id", userIds).limit(5000)
      : Promise.resolve({ data: [] as { assignee_id: string; due_date: string | null; estimated_hours: number | null }[] }),
    ctx.permissions.has("projects.read")
      ? supabase.from("project_members").select("user_id, project:projects!inner(status)")
          .eq("organization_id", ctx.organization.id).in("user_id", userIds).in("project.status", OPEN_PROJECT).limit(5000)
      : Promise.resolve({ data: [] as { user_id: string }[] }),
  ]);
  for (const t of tasks.data ?? []) {
    const w = out.get(t.assignee_id as string);
    if (!w) continue;
    w.openTasks += 1;
    if (t.due_date && t.due_date < today) w.overdue += 1;
    if (t.due_date && t.due_date <= horizon) {
      // Hours are tenths at most; work in tenths to avoid float drift.
      if (t.estimated_hours == null) w.unestimated += 1;
      else w.dueSoonHours = Math.round(w.dueSoonHours * 10 + Number(t.estimated_hours) * 10) / 10;
    }
  }
  for (const pm of (projects.data ?? []) as { user_id: string }[]) {
    const w = out.get(pm.user_id);
    if (w) w.activeProjects += 1;
  }
  return out;
}

function withLoad(w: Workload, capacity: number): Workload {
  return { ...w, loadPct: capacity > 0 ? Math.round((w.dueSoonHours / capacity) * 100) : null };
}

export async function listTeam(ctx: SessionContext, p: TeamParams) {
  const supabase = await createClient();
  let query = supabase.from("organization_members").select(MEMBER_SELECT)
    .eq("organization_id", ctx.organization.id).neq("role", "client");
  if (!p.suspended) query = query.eq("status", "active");
  if (p.role) query = query.eq("role", p.role);
  if (p.availability) query = query.eq("availability", p.availability);
  if (p.type) query = query.eq("employment_type", p.type);
  if (p.department) query = query.eq("department", p.department);
  const { data, error } = await query.limit(1000);
  if (error) throw new Error(`Could not load the team: ${error.message}`);
  let rows = (data ?? []) as unknown as TeamMember[];
  if (p.q) {
    const q = p.q.toLowerCase();
    rows = rows.filter((m) =>
      [m.profile?.full_name, m.profile?.email, m.job_title, m.department].some((v) => v?.toLowerCase().includes(q)));
  }
  const today = todayFor(ctx);
  const loads = await workloads(ctx, rows.map((m) => m.user_id), today);
  const list = rows.map((m) => ({ ...m, workload: withLoad(loads.get(m.user_id)!, Number(m.weekly_capacity_hours)) }));
  const name = (m: TeamMember) => (m.profile?.full_name || m.profile?.email || "").toLowerCase();
  const dir = p.dir === "asc" ? 1 : -1;
  list.sort((a, b) => {
    if (p.sort === "workload") return dir * ((a.workload.loadPct ?? -1) - (b.workload.loadPct ?? -1)) || name(a).localeCompare(name(b));
    if (p.sort === "tasks") return dir * (a.workload.openTasks - b.workload.openTasks) || name(a).localeCompare(name(b));
    return dir * name(a).localeCompare(name(b));
  });
  return { rows: list, today };
}

/** Distinct departments for the filter. */
export async function teamDepartments(ctx: SessionContext) {
  const supabase = await createClient();
  const { data } = await supabase.from("organization_members").select("department")
    .eq("organization_id", ctx.organization.id).neq("role", "client").not("department", "is", null).limit(1000);
  return [...new Set((data ?? []).map((d) => d.department as string))].sort((a, b) => a.localeCompare(b));
}

export async function getTeamMember(ctx: SessionContext, userId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("organization_members").select(MEMBER_SELECT)
    .eq("organization_id", ctx.organization.id).eq("user_id", userId).neq("role", "client").maybeSingle();
  if (error) throw new Error(`Could not load the team member: ${error.message}`);
  if (!data) return null;
  const member = data as unknown as TeamMember;
  const today = todayFor(ctx);
  const loads = await workloads(ctx, [userId], today);
  return { ...member, workload: withLoad(loads.get(userId)!, Number(member.weekly_capacity_hours)), today };
}

export type MemberProject = {
  id: string;
  name: string;
  kind: string;
  type: string;
  custom_type: string | null;
  status: string;
  end_date: string | null;
  client: { id: string; name: string } | null;
  lead: boolean;
};

/** Open projects the person is on (as a team member or as the lead). */
export async function memberProjects(ctx: SessionContext, userId: string): Promise<MemberProject[]> {
  if (!ctx.permissions.has("projects.read")) return [];
  const supabase = await createClient();
  const cols = "id, name, kind, type, custom_type, status, end_date, owner_id, client:clients(id, name)";
  const [asMember, asLead] = await Promise.all([
    supabase.from("project_members").select(`project:projects!inner(${cols})`)
      .eq("organization_id", ctx.organization.id).eq("user_id", userId).in("project.status", OPEN_PROJECT).limit(200),
    supabase.from("projects").select(cols).eq("organization_id", ctx.organization.id)
      .eq("owner_id", userId).in("status", OPEN_PROJECT).limit(200),
  ]);
  if (asMember.error) throw new Error(`Could not load projects: ${asMember.error.message}`);
  if (asLead.error) throw new Error(`Could not load projects: ${asLead.error.message}`);
  type Row = Omit<MemberProject, "lead"> & { owner_id: string | null };
  const map = new Map<string, MemberProject>();
  for (const r of (asMember.data ?? []) as unknown as { project: Row }[]) map.set(r.project.id, { ...r.project, lead: r.project.owner_id === userId });
  for (const r of (asLead.data ?? []) as unknown as Row[]) map.set(r.id, { ...r, lead: true });
  return [...map.values()]
    .map(({ id, name, kind, type, custom_type, status, end_date, client, lead }) => ({ id, name, kind, type, custom_type, status, end_date, client, lead }))
    .sort((a, b) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999"));
}
