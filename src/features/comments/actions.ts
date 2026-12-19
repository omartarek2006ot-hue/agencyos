"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";

const body = z.string().trim().min(1, "Write a comment").max(5000, "Comments are limited to 5,000 characters");
const addSchema = z.object({ target: z.enum(["project", "task"]), targetId: z.uuid(), body });

function pathFor(target: "project" | "task", id: string) {
  return target === "project" ? `/projects/${id}` : `/tasks/${id}`;
}

export async function addComment(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const data = addSchema.parse(input);
    const ctx = await requirePermission(data.target === "project" ? "projects.read" : "tasks.read");
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("comments")
      .insert({
        organization_id: ctx.organization.id,
        [`${data.target}_id`]: data.targetId,
        author_id: ctx.user.id,
        body: data.body,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath(pathFor(data.target, data.targetId));
    return { ok: true, data: { id: row.id }, message: "Comment posted." };
  });
}

export async function editComment(id: string, text: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const commentId = z.uuid().parse(id);
    const value = body.parse(text);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("comments")
      .update({ body: value })
      .eq("id", commentId)
      .eq("author_id", ctx.user.id)
      .select("project_id, task_id")
      .maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "You can only edit your own comments." };
    revalidatePath(row.task_id ? `/tasks/${row.task_id}` : `/projects/${row.project_id}`);
    return { ok: true, data: undefined, message: "Comment updated." };
  });
}

export async function deleteComment(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const commentId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("comments")
      .delete()
      .eq("id", commentId)
      .eq("organization_id", ctx.organization.id)
      .select("project_id, task_id")
      .maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "You do not have permission to delete this comment." };
    revalidatePath(row.task_id ? `/tasks/${row.task_id}` : `/projects/${row.project_id}`);
    return { ok: true, data: undefined, message: "Comment deleted." };
  });
}
