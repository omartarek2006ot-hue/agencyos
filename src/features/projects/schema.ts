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
