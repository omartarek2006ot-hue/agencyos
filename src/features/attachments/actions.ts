"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { ATTACHMENTS_BUCKET, MAX_ATTACHMENT_BYTES, removeStorageObjects } from "@/lib/storage";
import type { Permission } from "@/lib/auth/permissions";

const ENTITY = { client: "clients", project: "projects", task: "tasks" } as const;
export type AttachmentEntity = keyof typeof ENTITY;

const registerSchema = z.object({
  entity: z.enum(["client", "project", "task"]),
  entityId: z.uuid(),
  path: z.string().min(1).max(500),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().max(120).optional(),
  size: z.number().int().min(0).max(MAX_ATTACHMENT_BYTES),
});

function pathFor(entity: AttachmentEntity, id: string) {
  return entity === "client" ? `/clients/${id}` : entity === "project" ? `/projects/${id}` : `/tasks/${id}`;
}

/** Records a file the browser has already uploaded to Storage (RLS checked both places). */
export async function registerAttachment(input: z.input<typeof registerSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const data = registerSchema.parse(input);
    const moduleKey = ENTITY[data.entity];
    const ctx = await requirePermission(`${moduleKey}.write` as Permission);
    const prefix = `${ctx.organization.id}/${moduleKey}/${data.entityId}/`;
    if (!data.path.startsWith(prefix) || data.path.includes("..") || data.path.split("/").length !== 5) {
      return { ok: false, error: "Invalid upload." };
    }
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("attachments")
      .insert({
        organization_id: ctx.organization.id,
        [`${data.entity}_id`]: data.entityId,
        storage_path: data.path,
        file_name: data.fileName,
        mime_type: data.mimeType || null,
        size_bytes: data.size,
        uploaded_by: ctx.user.id,
      })
      .select("id")
      .single();
    if (error) {
      // Don't leave an orphaned object behind.
      await removeStorageObjects(supabase, ATTACHMENTS_BUCKET, [data.path]);
      return { ok: false, error: dbErrorMessage(error) };
    }
    revalidatePath(pathFor(data.entity, data.entityId));
    return { ok: true, data: { id: row.id }, message: `“${data.fileName}” uploaded.` };
  });
}

export async function deleteAttachment(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const attachmentId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row } = await supabase
      .from("attachments")
      .select("id, storage_path, file_name, client_id, project_id, task_id")
      .eq("id", attachmentId)
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    if (!row) return { ok: false, error: "File not found." };
    const { data: deleted, error } = await supabase.from("attachments").delete().eq("id", attachmentId).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!deleted) return { ok: false, error: "You do not have permission to perform this action." };
    await removeStorageObjects(supabase, ATTACHMENTS_BUCKET, [row.storage_path]);
    const entity: AttachmentEntity = row.task_id ? "task" : row.project_id ? "project" : "client";
    revalidatePath(pathFor(entity, (row.task_id ?? row.project_id ?? row.client_id) as string));
    return { ok: true, data: undefined, message: `“${row.file_name}” deleted.` };
  });
}

/** Short-lived signed download link, issued as the user (Storage RLS applies). */
export async function getAttachmentUrl(id: string): Promise<ActionResult<{ url: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission();
    const attachmentId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row } = await supabase
      .from("attachments")
      .select("storage_path, file_name")
      .eq("id", attachmentId)
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    if (!row) return { ok: false, error: "File not found." };
    const { data, error } = await supabase.storage
      .from(ATTACHMENTS_BUCKET)
      .createSignedUrl(row.storage_path, 60, { download: row.file_name });
    if (error || !data) return { ok: false, error: "Could not prepare the download. Please try again." };
    return { ok: true, data: { url: data.signedUrl } };
  });
}
