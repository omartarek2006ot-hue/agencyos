import { z } from "zod";
import { currencyCode, optionalAmount, optionalDate, optionalText, optionalUuid } from "@/lib/validation";

export const PROJECT_TYPES = [
  "social_media_campaign", "branding", "photography", "videography",
  "digital_advertising", "marketing_strategy", "graphic_design", "other",
] as const;
export const PROJECT_STATUSES = ["planning", "active", "on_hold", "completed", "cancelled"] as const;
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export const projectQuickSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(160),
    clientId: z.uuid("Choose a client"),
    kind: z.enum(["project", "campaign"]),
    type: z.enum(PROJECT_TYPES),
    customType: optionalText(80),
    status: z.enum(PROJECT_STATUSES),
    priority: z.enum(PRIORITIES),
    startDate: optionalDate,
    endDate: optionalDate,
    budget: optionalAmount,
    currency: currencyCode,
    ownerId: optionalUuid,
    description: optionalText(4000),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  })
  .refine((v) => v.type !== "other" || !!v.customType, { message: "Describe the service", path: ["customType"] });

export type ProjectQuickInput = z.input<typeof projectQuickSchema>;

/** Full create/edit form: the quick fields plus the assigned team. */
export const projectSchema = projectQuickSchema.and(
  z.object({ memberIds: z.array(z.uuid()).max(50, "Up to 50 people per project") }),
);
export type ProjectInput = z.input<typeof projectSchema>;

export const PROJECT_SORTS = ["name", "status", "priority", "start_date", "end_date", "created_at"] as const;

export const milestoneSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(160),
  dueDate: optionalDate,
  description: optionalText(2000),
});
export type MilestoneInput = z.input<typeof milestoneSchema>;

export const DELIVERABLE_STATUSES = ["not_started", "in_progress", "in_review", "approved", "delivered"] as const;

export const deliverableSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(160),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,5}$/, "Enter a whole number")
    .refine((v) => Number(v) >= 1 && Number(v) <= 10000, "Between 1 and 10,000"),
  dueDate: optionalDate,
  status: z.enum(DELIVERABLE_STATUSES),
  assigneeId: optionalUuid,
  description: optionalText(2000),
});
export type DeliverableInput = z.input<typeof deliverableSchema>;

export function projectTypeLabel(type: string, custom?: string | null) {
  if (type === "other") return custom || "Other";
  return type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
