"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { toDbAmount } from "@/lib/money";
import { ATTACHMENTS_BUCKET, removeStorageObjects } from "@/lib/storage";
import {
  DELIVERABLE_STATUSES, PROJECT_STATUSES, deliverableSchema, milestoneSchema, projectQuickSchema, projectSchema,
  type DeliverableInput, type MilestoneInput, type ProjectInput, type ProjectQuickInput,
} from "./schema";

type Supa = Awaited<ReturnType<typeof createClient>>;

function projectRow(data: z.output<typeof projectQuickSchema>) {
  return {
    client_id: data.clientId,
    name: data.name,
    kind: data.kind,
    type: data.type,
    custom_type: data.type === "other" ? data.customType ?? null : null,
    status: data.status,
    priority: data.priority,
    start_date: data.startDate ?? null,
    end_date: data.endDate ?? null,
    budget: data.budget ? toDbAmount(data.budget) : null, // exact decimal string, never a float
    currency: data.currency,
    owner_id: data.ownerId ?? null,
    description: data.description ?? null,
  };
}

function revalidateProject(id?: string, clientId?: string) {
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  if (id) revalidatePath(`/projects/${id}`);
  if (clientId) revalidatePath(`/clients/${clientId}`);
}

/** Only active staff of this organization can be put on a project. */
async function validMemberIds(supabase: Supa, ctx: SessionContext, ids: string[]): Promise<string[] | string> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return [];
  const { data } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", ctx.organization.id)
    .eq("status", "active")
    .neq("role", "client")
    .in("user_id", unique);
  const found = new Set((data ?? []).map((m) => m.user_id));
  return unique.every((id) => found.has(id)) ? unique : "One of the selected people is not an active team member.";
}

async function syncMembers(supabase: Supa, ctx: SessionContext, projectId: string, memberIds: string[]) {
  const { data: current } = await supabase.from("project_members").select("user_id").eq("project_id", projectId);
  const have = new Set((current ?? []).map((m) => m.user_id));
  const want = new Set(memberIds);
  const add = memberIds.filter((id) => !have.has(id));
  const remove = [...have].filter((id) => !want.has(id));
  if (add.length) {
    const { error } = await supabase.from("project_members").insert(add.map((user_id) => ({ project_id: projectId, user_id, organization_id: ctx.organization.id })));
    if (error) return error;
  }
  if (remove.length) {
    const { error } = await supabase.from("project_members").delete().eq("project_id", projectId).in("user_id", remove);
    if (error) return error;
  }
  return null;
}

/** Quick create (dashboard). */
export async function createProject(input: ProjectQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const data = projectQuickSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("projects")
      .insert({ organization_id: ctx.organization.id, ...projectRow(data) })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateProject(row.id, data.clientId);
    return { ok: true, data: { id: row.id }, message: `${data.kind === "campaign" ? "Campaign" : "Project"} “${data.name}” created.` };
  });
}

export async function createProjectFull(input: ProjectInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const data = projectSchema.parse(input);
    const supabase = await createClient();
    const members = await validMemberIds(supabase, ctx, data.memberIds);
    if (typeof members === "string") return { ok: false, error: members, fieldErrors: { memberIds: [members] } };
    const { data: row, error } = await supabase
      .from("projects")
      .insert({ organization_id: ctx.organization.id, ...projectRow(data) })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    const memberError = await syncMembers(supabase, ctx, row.id, members);
    revalidateProject(row.id, data.clientId);
    const noun = data.kind === "campaign" ? "Campaign" : "Project";
    if (memberError) return { ok: true, data: { id: row.id }, message: `${noun} created, but the team could not be saved. Edit it to try again.` };
    return { ok: true, data: { id: row.id }, message: `${noun} “${data.name}” created.` };
  });
}

export async function updateProject(id: string, input: ProjectInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const projectId = z.uuid().parse(id);
    const data = projectSchema.parse(input);
    const supabase = await createClient();
    const members = await validMemberIds(supabase, ctx, data.memberIds);
    if (typeof members === "string") return { ok: false, error: members, fieldErrors: { memberIds: [members] } };
    const { data: before } = await supabase.from("projects").select("client_id").eq("id", projectId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!before) return { ok: false, error: "Project not found." };
    const { error } = await supabase.from("projects").update(projectRow(data)).eq("id", projectId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    const memberError = await syncMembers(supabase, ctx, projectId, members);
    if (memberError) return { ok: false, error: dbErrorMessage(memberError) };
    revalidateProject(projectId, data.clientId);
    if (before.client_id !== data.clientId) revalidatePath(`/clients/${before.client_id}`);
    return { ok: true, data: { id: projectId }, message: "Changes saved." };
  });
}

export async function setProjectStatus(id: string, status: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const projectId = z.uuid().parse(id);
    const value = z.enum(PROJECT_STATUSES).parse(status);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("projects").update({ status: value }).eq("id", projectId).eq("organization_id", ctx.organization.id)
      .select("client_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Project not found." };
    revalidateProject(projectId, data.client_id);
    return { ok: true, data: undefined, message: "Status updated." };
  });
}

export async function deleteProject(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.delete");
    const projectId = z.uuid().parse(id);
    const supabase = await createClient();
    const { count: invoices } = await supabase
      .from("invoices").select("id", { count: "exact", head: true }).eq("project_id", projectId);
    if (invoices) {
      return { ok: false, error: "This project has invoices, which must be kept for your records. Mark it completed or cancelled instead." };
    }
    const { data: project } = await supabase
      .from("projects").select("client_id").eq("id", projectId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!project) return { ok: false, error: "Project not found." };
    const { data: taskIds } = await supabase.from("tasks").select("id").eq("project_id", projectId);
    const ids = (taskIds ?? []).map((t) => t.id);
    const { data: files } = await supabase
      .from("attachments")
      .select("storage_path")
      .or(ids.length ? `project_id.eq.${projectId},task_id.in.(${ids.join(",")})` : `project_id.eq.${projectId}`);
    const { data: deleted, error } = await supabase
      .from("projects").delete().eq("id", projectId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!deleted) return { ok: false, error: "You do not have permission to perform this action." };
    await removeStorageObjects(supabase, ATTACHMENTS_BUCKET, (files ?? []).map((f) => f.storage_path));
    revalidateProject(undefined, project.client_id);
    revalidatePath("/tasks");
    return { ok: true, data: undefined, message: "Project deleted." };
  });
}

// ---- Milestones ---------------------------------------------------------------

async function projectGuard(supabase: Supa, ctx: SessionContext, projectId: string) {
  const { data } = await supabase.from("projects").select("id").eq("id", projectId).eq("organization_id", ctx.organization.id).maybeSingle();
  return Boolean(data);
}

export async function saveMilestone(projectId: string, milestoneId: string | null, input: MilestoneInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const pid = z.uuid().parse(projectId);
    const mid = milestoneId ? z.uuid().parse(milestoneId) : null;
    const data = milestoneSchema.parse(input);
    const supabase = await createClient();
    if (!(await projectGuard(supabase, ctx, pid))) return { ok: false, error: "Project not found." };
    const row = { title: data.title, due_date: data.dueDate ?? null, description: data.description ?? null };
    if (mid) {
      const { data: updated, error } = await supabase.from("project_milestones").update(row).eq("id", mid).eq("project_id", pid).select("id").maybeSingle();
      if (error) return { ok: false, error: dbErrorMessage(error) };
      if (!updated) return { ok: false, error: "Milestone not found." };
    } else {
      const { count } = await supabase.from("project_milestones").select("id", { count: "exact", head: true }).eq("project_id", pid);
      const { error } = await supabase.from("project_milestones").insert({ ...row, project_id: pid, organization_id: ctx.organization.id, position: count ?? 0 });
      if (error) return { ok: false, error: dbErrorMessage(error) };
    }
    revalidatePath(`/projects/${pid}`);
    return { ok: true, data: undefined, message: mid ? "Milestone updated." : "Milestone added." };
  });
}

export async function toggleMilestone(id: string, done: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const mid = z.uuid().parse(id);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("project_milestones")
      .update({ completed_at: done ? new Date().toISOString() : null })
      .eq("id", mid).eq("organization_id", ctx.organization.id)
      .select("project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Milestone not found." };
    revalidatePath(`/projects/${data.project_id}`);
    return { ok: true, data: undefined, message: done ? "Milestone completed." : "Milestone reopened." };
  });
}

export async function deleteMilestone(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const mid = z.uuid().parse(id);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("project_milestones").delete().eq("id", mid).eq("organization_id", ctx.organization.id).select("project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Milestone not found." };
    revalidatePath(`/projects/${data.project_id}`);
    return { ok: true, data: undefined, message: "Milestone deleted." };
  });
}

// ---- Deliverables -------------------------------------------------------------

export async function saveDeliverable(projectId: string, deliverableId: string | null, input: DeliverableInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const pid = z.uuid().parse(projectId);
    const did = deliverableId ? z.uuid().parse(deliverableId) : null;
    const data = deliverableSchema.parse(input);
    const supabase = await createClient();
    if (!(await projectGuard(supabase, ctx, pid))) return { ok: false, error: "Project not found." };
    if (data.assigneeId) {
      const ok = await validMemberIds(supabase, ctx, [data.assigneeId]);
      if (typeof ok === "string") return { ok: false, error: ok, fieldErrors: { assigneeId: [ok] } };
    }
    const row = {
      title: data.title,
      quantity: Number(data.quantity),
      due_date: data.dueDate ?? null,
      status: data.status,
      assignee_id: data.assigneeId ?? null,
      description: data.description ?? null,
    };
    const { data: saved, error } = did
      ? await supabase.from("project_deliverables").update(row).eq("id", did).eq("project_id", pid).select("id").maybeSingle()
      : await supabase.from("project_deliverables").insert({ ...row, project_id: pid, organization_id: ctx.organization.id }).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!saved) return { ok: false, error: "Deliverable not found." };
    revalidatePath(`/projects/${pid}`);
    return { ok: true, data: undefined, message: did ? "Deliverable updated." : "Deliverable added." };
  });
}

export async function setDeliverableStatus(id: string, status: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const did = z.uuid().parse(id);
    const value = z.enum(DELIVERABLE_STATUSES).parse(status);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("project_deliverables").update({ status: value }).eq("id", did).eq("organization_id", ctx.organization.id)
      .select("project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Deliverable not found." };
    revalidatePath(`/projects/${data.project_id}`);
    return { ok: true, data: undefined, message: "Deliverable updated." };
  });
}

export async function deleteDeliverable(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const did = z.uuid().parse(id);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("project_deliverables").delete().eq("id", did).eq("organization_id", ctx.organization.id).select("project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data) return { ok: false, error: "Deliverable not found." };
    revalidatePath(`/projects/${data.project_id}`);
    return { ok: true, data: undefined, message: "Deliverable deleted." };
  });
}
