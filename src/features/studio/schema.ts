import { z } from "zod";
import { optionalDate, optionalText, optionalUuid } from "@/lib/validation";

export const CONTENT_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube", "linkedin", "x", "snapchat", "website", "other"] as const;
export const CONTENT_TYPES = ["post", "reel", "story", "carousel", "video", "short", "article", "ad", "other"] as const;
export const CONTENT_STATUSES = ["idea", "drafting", "in_review", "changes_requested", "approved", "scheduled", "published", "cancelled"] as const;
export const PRODUCTION_KINDS = ["photography", "videography", "editing", "design", "other"] as const;
export const PRODUCTION_STAGES = ["planning", "pre_production", "shooting", "editing", "review", "delivered", "cancelled"] as const;
export const MEDIA_KINDS = ["image", "video", "audio", "document"] as const;
export const APPROVAL_STATUSES = ["pending", "changes_requested", "approved", "rejected", "withdrawn"] as const;
export const APPROVAL_AUDIENCES = ["client", "internal"] as const;
export const DECISION_KINDS = ["comment", "approved", "changes_requested", "rejected"] as const;

export type ContentStatus = (typeof CONTENT_STATUSES)[number];

/** Statuses a writer can pick by hand. "Approved" comes from the approvals workflow (or a reviewer). */
export function selectableContentStatuses(canReview: boolean, current?: string): ContentStatus[] {
  return CONTENT_STATUSES.filter((s) => s !== "approved" || canReview || current === "approved");
}

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn",
  x: "X", snapchat: "Snapchat", website: "Website", other: "Other",
};
export function platformLabel(p: string) {
  return PLATFORM_LABEL[p] ?? p;
}

const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const optionalTime = z
  .string()
  .optional()
  .transform((v) => (v ? v.slice(0, 5) : undefined))
  .refine((v) => v === undefined || timeRe.test(v), "Enter a time like 18:30");

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || /^https?:\/\/[^\s]+\.[^\s]+/i.test(v), "Enter a full link starting with https://");

export const contentSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(160),
  clientId: z.uuid("Choose a client"),
  projectId: optionalUuid,
  platform: z.enum(CONTENT_PLATFORMS),
  contentType: z.enum(CONTENT_TYPES),
  publishDate: z.iso.date("Choose a publish date"),
  publishTime: optionalTime,
  status: z.enum(CONTENT_STATUSES),
  assigneeId: optionalUuid,
  caption: optionalText(5000),
  publishedUrl: optionalUrl,
  notes: optionalText(2000),
});
export type ContentInput = z.input<typeof contentSchema>;

const dateTime = (label: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || timeRe.test(v), `Enter a ${label} like 09:00`);

export const productionSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(160),
    projectId: z.uuid("Choose a project"),
    deliverableId: optionalUuid,
    kind: z.enum(PRODUCTION_KINDS),
    stage: z.enum(PRODUCTION_STAGES),
    sessionDate: optionalDate,
    startTime: dateTime("start time"),
    endTime: dateTime("end time"),
    dueDate: optionalDate,
    location: optionalText(200),
    leadId: optionalUuid,
    notes: optionalText(2000),
  })
  .refine((v) => !v.startTime || !!v.sessionDate, { message: "Pick the session date", path: ["sessionDate"] })
  .refine((v) => !v.endTime || !!v.startTime, { message: "Add a start time first", path: ["endTime"] })
  .refine((v) => !v.startTime || !v.endTime || v.endTime > v.startTime, { message: "Must end after it starts", path: ["endTime"] });
export type ProductionInput = z.input<typeof productionSchema>;

export const crewSchema = z.object({
  jobId: z.uuid(),
  userId: z.uuid("Choose a team member"),
  roleLabel: optionalText(60),
});
export type CrewInput = z.input<typeof crewSchema>;

export const MAX_MEDIA_BYTES = 200 * 1024 * 1024;
export const MEDIA_TYPES = [
  "image/png", "image/jpeg", "image/webp", "image/gif",
  "video/mp4", "video/quicktime", "video/webm",
  "audio/mpeg", "audio/wav", "application/pdf",
] as const;
export const MEDIA_ACCEPT = MEDIA_TYPES.join(",");

const tags = z
  .string()
  .max(800)
  .optional()
  .transform((v) =>
    Array.from(new Set((v ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))),
  )
  .refine((t) => t.length <= 20, "Up to 20 tags")
  .refine((t) => t.every((x) => x.length <= 40), "Tags can be up to 40 characters");

export const mediaMetaSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(160),
  projectId: optionalUuid,
  description: optionalText(1000),
  tags,
});
export type MediaMetaInput = z.input<typeof mediaMetaSchema>;

export const registerMediaSchema = z.object({
  clientId: z.uuid(),
  projectId: optionalUuid,
  path: z.string().min(1).max(500),
  title: z.string().trim().min(1).max(160),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(MEDIA_TYPES, "This file type is not supported"),
  size: z.number().int().min(1).max(MAX_MEDIA_BYTES),
  width: z.number().int().min(1).max(100000).optional(),
  height: z.number().int().min(1).max(100000).optional(),
  duration: z.number().min(0).max(1e7).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});
export type RegisterMediaInput = z.input<typeof registerMediaSchema>;

export const submitApprovalSchema = z
  .object({
    projectId: z.uuid("Choose a project"),
    title: z.string().trim().min(1, "Title is required").max(160),
    description: optionalText(2000),
    audience: z.enum(APPROVAL_AUDIENCES),
    dueDate: optionalDate,
    deliverableId: optionalUuid,
    contentItemId: optionalUuid,
    note: optionalText(2000),
    assetIds: z.array(z.uuid()).max(30, "Up to 30 files per round"),
  })
  .refine((v) => v.assetIds.length > 0 || !!v.contentItemId, {
    message: "Select at least one file, or link a content item",
    path: ["assetIds"],
  });
export type SubmitApprovalInput = z.input<typeof submitApprovalSchema>;

export const resubmitSchema = z.object({
  note: optionalText(2000),
  assetIds: z.array(z.uuid()).max(30, "Up to 30 files per round"),
});
export type ResubmitInput = z.input<typeof resubmitSchema>;

export const decisionSchema = z
  .object({
    kind: z.enum(DECISION_KINDS),
    comment: optionalText(5000),
    internal: z.boolean().optional(),
  })
  .refine((v) => v.kind !== "comment" || !!v.comment, { message: "Write a comment", path: ["comment"] })
  .refine((v) => !["changes_requested", "rejected"].includes(v.kind) || (v.comment?.length ?? 0) >= 3, {
    message: "Explain what needs to change",
    path: ["comment"],
  });
export type DecisionInput = z.input<typeof decisionSchema>;
