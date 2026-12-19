"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { ATTACHMENTS_BUCKET, removeStorageObjects } from "@/lib/storage";
import { TASK_STATUSES, taskQuickSchema, taskSchema, type TaskInput, type TaskQuickInput } from "./schema";

type Supa = Awaited<ReturnType<typeof createClient>>;

async function checkAssignee(supabase: Supa, ctx: SessionContext, assigneeId: string | undefined) {
  if (!assigneeId) return null;
  const { data } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", ctx.organization.id)
    .eq("user_id", assigneeId)
    .eq("status", "active")
    .neq("role", "client")
    .maybeSingle();
  return data ? null : "Choose an active team member.";
}

function revalidateTask(id?: string, projectId?: string | null) {
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  revalidatePath("/calendar");
  if (id) revalidatePath(`/tasks/${id}`);
  if (projectId) revalidatePath(`/projects/${projectId}`);
}

function taskRow(data: z.output<typeof taskQuickSchema> & { startDate?: string }) {
  return {
    title: data.title,
    project_id: data.projectId ?? null,
    client_id: data.projectId ? null : (data.clientId ?? null), // inherited from the project when set
    assignee_id: data.assigneeId ?? null,
    status: data.status,
    priority: data.priority,
    due_date: data.dueDate ?? null,
    estimated_hours: data.estimatedHours ?? null,
    description: data.description ?? null,
  };
}

/** Quick create (dashboard). */
export async function createTask(input: TaskQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.write");
    const data = taskQuickSchema.parse(input);
    const supabase = await createClient();
    const assigneeError = await checkAssignee(supabase, ctx, data.assigneeId);
    if (assigneeError) return { ok: false, error: assigneeError, fieldErrors: { assigneeId: [assigneeError] } };
    const { data: row, error } = await supabase
      .from("tasks")
      .insert({ organization_id: ctx.organization.id, ...taskRow(data), position: Date.now() / 1000 })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateTask(row.id, data.projectId);
    return { ok: true, data: { id: row.id }, message: `Task “${data.title}” created.` };
  });
}

export async function createTaskFull(input: TaskInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.write");
    const data = taskSchema.parse(input);
    const supabase = await createClient();
    const assigneeError = await checkAssignee(supabase, ctx, data.assigneeId);
    if (assigneeError) return { ok: false, error: assigneeError, fieldErrors: { assigneeId: [assigneeError] } };
    const { data: row, error } = await supabase
      .from("tasks")
      .insert({ organization_id: ctx.organization.id, ...taskRow(data), start_date: data.startDate ?? null, position: Date.now() / 1000 })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateTask(row.id, data.projectId);
    return { ok: true, data: { id: row.id }, message: `Task “${data.title}” created.` };
  });
}

export async function updateTask(id: string, input: TaskInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.write");
    const taskId = z.uuid().parse(id);
    const data = taskSchema.parse(input);
    const supabase = await createClient();
    const assigneeError = await checkAssignee(supabase, ctx, data.assigneeId);
    if (assigneeError) return { ok: false, error: assigneeError, fieldErrors: { assigneeId: [assigneeError] } };
    const { data: before } = await supabase.from("tasks").select("project_id").eq("id", taskId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!before) return { ok: false, error: "Task not found." };
    const { error } = await supabase
      .from("tasks")
      .update({ ...taskRow(data), start_date: data.startDate ?? null })
      .eq("id", taskId)
      .eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateTask(taskId, data.projectId);
    if (before.project_id && before.project_id !== data.projectId) revalidatePath(`/projects/${before.project_id}`);
    return { ok: true, data: { id: taskId }, message: "Task updated." };
  });
}

const moveSchema = z.object({
  id: z.uuid(),
  status: z.enum(TASK_STATUSES),
  position: z.number().finite().optional(),
});

/** Status change from the list, detail page or Kanban board (with optional ordering). */
export async function moveTask(input: z.input<typeof moveSchema>): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.write");
    const data = moveSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("tasks")
      .update({ status: data.status, ...(data.position !== undefined ? { position: data.position } : {}) })
      .eq("id", data.id)
      .eq("organization_id", ctx.organization.id)
      .select("project_id")
      .maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Task not found." };
    revalidateTask(data.id, row.project_id);
    return { ok: true, data: undefined, message: data.status === "completed" ? "Task completed." : undefined };
  });
}

export async function deleteTask(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.delete");
    const taskId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: files } = await supabase.from("attachments").select("storage_path").eq("task_id", taskId);
    const { data: row, error } = await supabase
      .from("tasks").delete().eq("id", taskId).eq("organization_id", ctx.organization.id).select("project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Task not found." };
    await removeStorageObjects(supabase, ATTACHMENTS_BUCKET, (files ?? []).map((f) => f.storage_path));
    revalidateTask(undefined, row.project_id);
    return { ok: true, data: undefined, message: "Task deleted." };
  });
}
