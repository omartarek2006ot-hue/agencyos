"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { removeStorageObjects } from "@/lib/storage";
import { zonedToUtc } from "@/lib/tz";
import {
  CONTENT_STATUSES, contentSchema, crewSchema, decisionSchema, mediaMetaSchema, productionSchema, registerMediaSchema,
  resubmitSchema, submitApprovalSchema, PRODUCTION_STAGES,
  type ContentInput, type CrewInput, type DecisionInput, type MediaMetaInput, type ProductionInput, type RegisterMediaInput,
  type ResubmitInput, type SubmitApprovalInput,
} from "./schema";
import { MEDIA_BUCKET } from "./constants";

type Supa = Awaited<ReturnType<typeof createClient>>;

async function isStaff(supabase: Supa, ctx: SessionContext, userId: string | undefined) {
  if (!userId) return true;
  const { data } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", ctx.organization.id)
    .eq("user_id", userId)
    .eq("status", "active")
    .neq("role", "client")
    .maybeSingle();
  return !!data;
}

function fieldError(field: string, message: string): { ok: false; error: string; fieldErrors: Record<string, string[]> } {
  return { ok: false, error: message, fieldErrors: { [field]: [message] } };
}

function revalidateStudio(...paths: (string | null | undefined)[]) {
  revalidatePath("/studio/content");
  revalidatePath("/studio/production");
  revalidatePath("/studio/media");
  revalidatePath("/studio/approvals");
  revalidatePath("/calendar");
  revalidatePath("/portal", "layout");
  for (const p of paths) if (p) revalidatePath(p);
}

// ---------------------------------------------------------------------------
// Content planner
// ---------------------------------------------------------------------------
function contentRow(d: z.output<typeof contentSchema>) {
  return {
    title: d.title,
    client_id: d.clientId,
    project_id: d.projectId ?? null,
    platform: d.platform,
    content_type: d.contentType,
    publish_date: d.publishDate,
    publish_time: d.publishTime ?? null,
    status: d.status,
    assignee_id: d.assigneeId ?? null,
    caption: d.caption ?? null,
    published_url: d.publishedUrl ?? null,
    notes: d.notes ?? null,
  };
}

export async function saveContent(id: string | null, input: ContentInput): Promise<ActionResult<{ id: string }>> {
  return runAction<{ id: string }>(async () => {
    const ctx = await requirePermission("creative.write");
    const data = contentSchema.parse(input);
    const supabase = await createClient();
    if (!(await isStaff(supabase, ctx, data.assigneeId))) {
      return fieldError("assigneeId", "Choose an active team member.");
    }
    if (id) {
      const contentId = z.uuid().parse(id);
      const { data: row, error } = await supabase.from("content_items").update(contentRow(data))
        .eq("id", contentId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
      if (error) return { ok: false, error: dbErrorMessage(error) };
      if (!row) return { ok: false, error: "Content item not found." };
      revalidateStudio();
      return { ok: true, data: { id: contentId }, message: "Content updated." };
    }
    const { data: row, error } = await supabase.from("content_items")
      .insert({ organization_id: ctx.organization.id, ...contentRow(data) }).select("id").single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio();
    return { ok: true, data: { id: row.id }, message: `“${data.title}” added to the plan.` };
  });
}

export async function setContentStatus(id: string, status: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const contentId = z.uuid().parse(id);
    const next = z.enum(CONTENT_STATUSES).parse(status);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("content_items").update({ status: next })
      .eq("id", contentId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Content item not found." };
    revalidateStudio();
    return { ok: true, data: undefined, message: next === "published" ? "Marked as published." : undefined };
  });
}

export async function deleteContent(id: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const contentId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("content_items").delete()
      .eq("id", contentId).eq("organization_id", ctx.organization.id).select("title").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Content item not found." };
    revalidateStudio();
    return { ok: true, data: undefined, message: `“${row.title}” deleted.` };
  });
}

// ---------------------------------------------------------------------------
// Production
// ---------------------------------------------------------------------------
function productionRow(ctx: SessionContext, d: z.output<typeof productionSchema>) {
  const tz = ctx.organization.timezone;
  const startsAt = d.sessionDate && d.startTime ? zonedToUtc(d.sessionDate, d.startTime, tz).toISOString()
    : d.sessionDate ? zonedToUtc(d.sessionDate, "00:00", tz).toISOString() : null;
  const endsAt = d.sessionDate && d.endTime ? zonedToUtc(d.sessionDate, d.endTime, tz).toISOString() : null;
  return {
    title: d.title,
    project_id: d.projectId,
    deliverable_id: d.deliverableId ?? null,
    kind: d.kind,
    stage: d.stage,
    starts_at: startsAt,
    ends_at: endsAt,
    all_day: !!d.sessionDate && !d.startTime,
    due_date: d.dueDate ?? null,
    location: d.location ?? null,
    lead_id: d.leadId ?? null,
    notes: d.notes ?? null,
  };
}

export async function saveProduction(id: string | null, input: ProductionInput): Promise<ActionResult<{ id: string }>> {
  return runAction<{ id: string }>(async () => {
    const ctx = await requirePermission("creative.write");
    const data = productionSchema.parse(input);
    const supabase = await createClient();
    if (!(await isStaff(supabase, ctx, data.leadId))) {
      return fieldError("leadId", "Choose an active team member.");
    }
    const { data: project } = await supabase.from("projects").select("client_id")
      .eq("id", data.projectId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!project) return fieldError("projectId", "Project not found.");
    const row = { ...productionRow(ctx, data), client_id: project.client_id };
    if (id) {
      const jobId = z.uuid().parse(id);
      const { data: saved, error } = await supabase.from("production_jobs").update(row)
        .eq("id", jobId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
      if (error) return { ok: false, error: dbErrorMessage(error) };
      if (!saved) return { ok: false, error: "Production not found." };
      revalidateStudio(`/studio/production/${jobId}`, `/projects/${data.projectId}`);
      return { ok: true, data: { id: jobId }, message: "Production updated." };
    }
    const { data: saved, error } = await supabase.from("production_jobs")
      .insert({ organization_id: ctx.organization.id, ...row }).select("id").single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio(`/projects/${data.projectId}`);
    return { ok: true, data: { id: saved.id }, message: `“${data.title}” scheduled.` };
  });
}

export async function setProductionStage(id: string, stage: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const jobId = z.uuid().parse(id);
    const next = z.enum(PRODUCTION_STAGES).parse(stage);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("production_jobs").update({ stage: next })
      .eq("id", jobId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Production not found." };
    revalidateStudio(`/studio/production/${jobId}`);
    return { ok: true, data: undefined, message: next === "delivered" ? "Marked as delivered." : undefined };
  });
}

export async function deleteProduction(id: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const jobId = z.uuid().parse(id);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("production_jobs").delete()
      .eq("id", jobId).eq("organization_id", ctx.organization.id).select("title, project_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Production not found." };
    revalidateStudio(`/projects/${row.project_id}`);
    return { ok: true, data: undefined, message: `“${row.title}” deleted.` };
  });
}

export async function addCrew(input: CrewInput): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const data = crewSchema.parse(input);
    const supabase = await createClient();
    if (!(await isStaff(supabase, ctx, data.userId))) {
      return fieldError("userId", "Choose an active team member.");
    }
    const { error } = await supabase.from("production_assignments")
      .insert({ job_id: data.jobId, user_id: data.userId, organization_id: ctx.organization.id, role_label: data.roleLabel ?? null });
    if (error) {
      return error.code === "23505"
        ? fieldError("userId", "Already on the crew.")
        : { ok: false, error: dbErrorMessage(error) };
    }
    revalidateStudio(`/studio/production/${data.jobId}`);
    return { ok: true, data: undefined, message: "Crew member added." };
  });
}

export async function removeCrew(jobId: string, userId: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const job = z.uuid().parse(jobId);
    const user = z.uuid().parse(userId);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("production_assignments").delete()
      .eq("job_id", job).eq("user_id", user).eq("organization_id", ctx.organization.id).select("job_id").maybeSingle();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!row) return { ok: false, error: "Crew member not found." };
    revalidateStudio(`/studio/production/${job}`);
    return { ok: true, data: undefined, message: "Removed from the crew." };
  });
}

// ---------------------------------------------------------------------------
// Media library
// ---------------------------------------------------------------------------

/** Records a file the browser has already uploaded to the private media bucket. */
export async function registerMedia(input: RegisterMediaInput): Promise<ActionResult<{ id: string }>> {
  return runAction<{ id: string }>(async () => {
    const ctx = await requirePermission("creative.write");
    const data = registerMediaSchema.parse(input);
    const supabase = await createClient();
    const prefix = `${ctx.organization.id}/media/${data.clientId}/`;
    if (!data.path.startsWith(prefix) || data.path.includes("..") || data.path.split("/").length !== 5) {
      return { ok: false, error: "Invalid upload." };
    }
    const { data: row, error } = await supabase.from("media_assets").insert({
      organization_id: ctx.organization.id,
      client_id: data.clientId,
      project_id: data.projectId ?? null,
      title: data.title,
      tags: data.tags ?? [],
      kind: "document", // set from the MIME type by the database
      storage_path: data.path,
      file_name: data.fileName,
      mime_type: data.mimeType,
      size_bytes: data.size,
      width: data.width ?? null,
      height: data.height ?? null,
      duration_seconds: data.duration != null ? Math.round(data.duration * 100) / 100 : null,
    }).select("id").single();
    if (error) {
      await removeStorageObjects(supabase, MEDIA_BUCKET, [data.path]);
      return { ok: false, error: dbErrorMessage(error) };
    }
    revalidateStudio();
    return { ok: true, data: { id: row.id }, message: `“${data.fileName}” uploaded.` };
  });
}

export async function updateMedia(id: string, input: MediaMetaInput): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const assetId = z.uuid().parse(id);
    const data = mediaMetaSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("media_assets")
      .update({ title: data.title, project_id: data.projectId ?? null, description: data.description ?? null, tags: data.tags })
      .eq("id", assetId).eq("organization_id", ctx.organization.id).select("id").maybeSingle();
    if (error) return { ok: false, error: error.code === "22023" ? "The project must belong to the file's client." : dbErrorMessage(error) };
    if (!row) return { ok: false, error: "File not found." };
    revalidateStudio();
    return { ok: true, data: undefined, message: "File details saved." };
  });
}

export async function deleteMedia(id: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    const ctx = await requirePermission("creative.write");
    const assetId = z.uuid().parse(id);
    const supabase = await createClient();
    const { count } = await supabase.from("approval_round_assets").select("asset_id", { count: "exact", head: true }).eq("asset_id", assetId);
    if (count) return { ok: false, error: "This file is part of an approval's history and cannot be deleted." };
    const { data: row, error } = await supabase.from("media_assets").delete()
      .eq("id", assetId).eq("organization_id", ctx.organization.id).select("storage_path, file_name").maybeSingle();
    if (error) {
      return { ok: false, error: error.code === "23503" ? "This file is part of an approval's history and cannot be deleted." : dbErrorMessage(error) };
    }
    if (!row) return { ok: false, error: "File not found." };
    await removeStorageObjects(supabase, MEDIA_BUCKET, [row.storage_path]);
    revalidateStudio();
    return { ok: true, data: undefined, message: `“${row.file_name}” deleted.` };
  });
}

/**
 * Short-lived signed links for previews/downloads, issued as the user so the
 * storage policies decide (staff with creative.read, or the client the file was
 * sent to for review).
 */
export async function getMediaUrls(ids: string[], download = false): Promise<ActionResult<Record<string, string>>> {
  return runAction(async () => {
    await requirePermission();
    const assetIds = z.array(z.uuid()).max(100).parse(ids);
    if (assetIds.length === 0) return { ok: true, data: {} };
    const supabase = await createClient();
    const { data: rows } = await supabase.from("media_assets").select("id, storage_path, file_name").in("id", assetIds);
    const out: Record<string, string> = {};
    await Promise.all((rows ?? []).map(async (r) => {
      const { data } = await supabase.storage.from(MEDIA_BUCKET)
        .createSignedUrl(r.storage_path, 60 * 15, download ? { download: r.file_name } : undefined);
      if (data?.signedUrl) out[r.id] = data.signedUrl;
    }));
    return { ok: true, data: out };
  });
}

// ---------------------------------------------------------------------------
// Approvals (all writes go through database functions with their own checks)
// ---------------------------------------------------------------------------
export async function submitApproval(input: SubmitApprovalInput): Promise<ActionResult<{ id: string }>> {
  return runAction<{ id: string }>(async () => {
    await requirePermission("creative.write");
    const d = submitApprovalSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("submit_approval", {
      p_project: d.projectId, p_title: d.title, p_description: d.description ?? null, p_audience: d.audience,
      p_due: d.dueDate ?? null, p_deliverable: d.deliverableId ?? null, p_content: d.contentItemId ?? null,
      p_note: d.note ?? null, p_assets: d.assetIds,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio(`/projects/${d.projectId}`);
    return { ok: true, data: { id: data as string }, message: d.audience === "client" ? "Sent to the client for approval." : "Submitted for internal review." };
  });
}

export async function resubmitApproval(id: string, input: ResubmitInput): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    await requirePermission("creative.write");
    const requestId = z.uuid().parse(id);
    const d = resubmitSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.rpc("resubmit_approval", { p_request: requestId, p_note: d.note ?? null, p_assets: d.assetIds });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio(`/studio/approvals/${requestId}`, `/portal/approvals/${requestId}`);
    return { ok: true, data: undefined, message: "Revision submitted." };
  });
}

const DECISION_MESSAGE: Record<string, string> = {
  comment: "Comment added.",
  approved: "Approved.",
  changes_requested: "Changes requested.",
  rejected: "Rejected.",
};

/** Used by staff and by portal clients; the database decides who may do what. */
export async function decideApproval(id: string, input: DecisionInput): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    await requirePermission();
    const requestId = z.uuid().parse(id);
    const d = decisionSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.rpc("decide_approval", {
      p_request: requestId, p_kind: d.kind, p_comment: d.comment ?? null, p_internal: d.internal ?? false,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio(`/studio/approvals/${requestId}`, `/portal/approvals/${requestId}`);
    return { ok: true, data: undefined, message: DECISION_MESSAGE[d.kind] };
  });
}

export async function withdrawApproval(id: string): Promise<ActionResult> {
  return runAction<undefined>(async () => {
    await requirePermission("creative.write");
    const requestId = z.uuid().parse(id);
    const supabase = await createClient();
    const { error } = await supabase.rpc("withdraw_approval", { p_request: requestId });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidateStudio(`/studio/approvals/${requestId}`);
    return { ok: true, data: undefined, message: "Request withdrawn." };
  });
}

/** A client's files, for the approval file picker. */
export async function listClientMedia(clientId: string): Promise<ActionResult<{ id: string; title: string; kind: string; file_name: string; project_id: string | null }[]>> {
  return runAction(async () => {
    const ctx = await requirePermission("creative.read");
    const id = z.uuid().parse(clientId);
    const supabase = await createClient();
    const { data, error } = await supabase.from("media_assets").select("id, title, kind, file_name, project_id")
      .eq("organization_id", ctx.organization.id).eq("client_id", id).order("created_at", { ascending: false }).limit(300);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    return { ok: true, data: data ?? [] };
  });
}
