import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { ilikeTerm, one, pageParam, pick, rangeFor, sortParam, uuidParam, PAGE_SIZE, type SearchParams } from "@/lib/list-params";
import { PRIORITIES, PROJECT_SORTS, PROJECT_STATUSES, PROJECT_TYPES } from "./schema";
import type { EditableProject } from "./project-form";

export function parseProjectListParams(params: SearchParams) {
  return {
    q: one(params, "q"),
    kind: pick(params, "kind", ["project", "campaign"] as const),
    status: pick(params, "status", [...PROJECT_STATUSES, "open"] as const),
    type: pick(params, "type", PROJECT_TYPES),
    priority: pick(params, "priority", PRIORITIES),
    client: uuidParam(params, "client"),
    member: one(params, "member") === "me" ? ("me" as const) : uuidParam(params, "member"),
    page: pageParam(params),
    ...sortParam(params, PROJECT_SORTS, { sort: "end_date", dir: "asc" }),
  };
}

export type ProjectListRow = {
  id: string;
  name: string;
  kind: "project" | "campaign";
  type: string;
  custom_type: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  end_date: string | null;
  budget: string | null;
  currency: string;
  client: { id: string; name: string; logo_url: string | null } | null;
  owner: { full_name: string; avatar_url: string | null } | null;
  members: { user_id: string; profile: { full_name: string; avatar_url: string | null } | null }[];
  tasks: { status: string }[];
};

export async function listProjects(ctx: SessionContext, p: ReturnType<typeof parseProjectListParams>) {
  const supabase = await createClient();
  const memberFilter = p.member === "me" ? ctx.user.id : p.member;
  let query = supabase
    .from("projects")
    .select(
      `id, name, kind, type, custom_type, status, priority, start_date, end_date, budget, currency,
       client:clients(id, name, logo_url),
       owner:profiles!projects_owner_id_fkey(full_name, avatar_url),
       members:project_members${memberFilter ? "!inner" : ""}(user_id, profile:profiles(full_name, avatar_url)),
       tasks(status)`,
      { count: "exact" },
    )
    .eq("organization_id", ctx.organization.id);
  if (p.q) query = query.ilike("name", ilikeTerm(p.q));
  if (p.kind) query = query.eq("kind", p.kind);
  if (p.status === "open") query = query.in("status", ["planning", "active", "on_hold"]);
  else if (p.status) query = query.eq("status", p.status);
  if (p.type) query = query.eq("type", p.type);
  if (p.priority) query = query.eq("priority", p.priority);
  if (p.client) query = query.eq("client_id", p.client);
  if (memberFilter) query = query.eq("members.user_id", memberFilter);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await query
    .order(p.sort, { ascending: p.dir === "asc", nullsFirst: false })
    .order("name")
    .range(from, to);
  if (error) throw new Error(`Could not load projects: ${error.message}`);
  const rows = (data ?? []).map((r) => ({ ...r, budget: r.budget === null ? null : String(r.budget) })) as unknown as ProjectListRow[];
  return { rows, total: count ?? 0, pageSize: PAGE_SIZE };
}

export type ProjectRecord = EditableProject & {
  created_at: string;
  client: { id: string; name: string; logo_url: string | null; status: string } | null;
  owner: { full_name: string; email: string; avatar_url: string | null } | null;
  members: { user_id: string; profile: { full_name: string; email: string; avatar_url: string | null } | null; member: { job_title: string | null }[] }[];
};

export async function getProject(ctx: SessionContext, id: string): Promise<ProjectRecord | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select(
      `*, client:clients(id, name, logo_url, status),
       owner:profiles!projects_owner_id_fkey(full_name, email, avatar_url),
       members:project_members(user_id, profile:profiles(full_name, email, avatar_url))`,
    )
    .eq("id", id)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load project: ${error.message}`);
  if (!data) return null;
  const members = (data.members ?? []) as ProjectRecord["members"];
  return {
    ...data,
    budget: data.budget === null ? null : String(data.budget),
    member_ids: members.map((m) => m.user_id),
    members,
  } as ProjectRecord;
}

export type MilestoneRow = { id: string; title: string; description: string | null; due_date: string | null; completed_at: string | null; position: number };
export type DeliverableRow = {
  id: string; title: string; description: string | null; quantity: number; due_date: string | null; status: string;
  assignee_id: string | null; assignee: { full_name: string; avatar_url: string | null } | null;
};

export async function getProjectPlan(ctx: SessionContext, projectId: string) {
  const supabase = await createClient();
  const [milestones, deliverables] = await Promise.all([
    supabase.from("project_milestones").select("id, title, description, due_date, completed_at, position")
      .eq("project_id", projectId).eq("organization_id", ctx.organization.id).order("position").order("created_at"),
    supabase.from("project_deliverables")
      .select("id, title, description, quantity, due_date, status, assignee_id, assignee:profiles!project_deliverables_assignee_id_fkey(full_name, avatar_url)")
      .eq("project_id", projectId).eq("organization_id", ctx.organization.id).order("due_date", { nullsFirst: false }).order("created_at"),
  ]);
  if (milestones.error) throw new Error(`Could not load milestones: ${milestones.error.message}`);
  if (deliverables.error) throw new Error(`Could not load deliverables: ${deliverables.error.message}`);
  return {
    milestones: (milestones.data ?? []) as MilestoneRow[],
    deliverables: (deliverables.data ?? []) as unknown as DeliverableRow[],
  };
}

export async function getComments(ctx: SessionContext, filter: { projectId?: string; taskId?: string }) {
  const supabase = await createClient();
  let query = supabase
    .from("comments")
    .select("id, body, created_at, edited_at, author_id, author:profiles(full_name, email, avatar_url)")
    .eq("organization_id", ctx.organization.id);
  if (filter.projectId) query = query.eq("project_id", filter.projectId);
  if (filter.taskId) query = query.eq("task_id", filter.taskId);
  const { data, error } = await query.order("created_at");
  if (error) throw new Error(`Could not load comments: ${error.message}`);
  return (data ?? []) as unknown as {
    id: string; body: string; created_at: string; edited_at: string | null; author_id: string | null;
    author: { full_name: string; email: string; avatar_url: string | null } | null;
  }[];
}

export async function getProjectFinancials(ctx: SessionContext, projectId: string) {
  if (!ctx.permissions.has("invoices.read")) return null;
  const supabase = await createClient();
  const [{ data: summary, error }, { data: invoices }] = await Promise.all([
    supabase.rpc("project_financial_summary", { p_project: projectId }),
    supabase.from("invoices")
      .select("id, invoice_number, status, issue_date, due_date, currency, total, balance_due")
      .eq("organization_id", ctx.organization.id).eq("project_id", projectId).order("issue_date", { ascending: false }),
  ]);
  if (error) throw new Error(`Could not load financials: ${error.message}`);
  return {
    summary: summary as { invoiced_base: string; collected_base: string; outstanding_base: string; invoice_count: number },
    invoices: (invoices ?? []).map((i) => ({ ...i, total: String(i.total), balance_due: String(i.balance_due) })) as {
      id: string; invoice_number: string; status: string; issue_date: string; due_date: string; currency: string; total: string; balance_due: string;
    }[],
  };
}
