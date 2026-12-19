"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { taskQuickSchema, type TaskQuickInput } from "./schema";

export async function createTask(input: TaskQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("tasks.write");
    const data = taskQuickSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("tasks")
      .insert({
        organization_id: ctx.organization.id,
        title: data.title,
        project_id: data.projectId ?? null,
        client_id: data.projectId ? null : (data.clientId ?? null), // inherited from the project when set
        assignee_id: data.assigneeId ?? null,
        status: data.status,
        priority: data.priority,
        due_date: data.dueDate ?? null,
        estimated_hours: data.estimatedHours ?? null,
        description: data.description ?? null,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/dashboard");
    return { ok: true, data: { id: row.id }, message: `Task “${data.title}” created.` };
  });
}
