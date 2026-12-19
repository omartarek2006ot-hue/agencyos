import { z } from "zod";
import { optionalText, optionalUuid, optionalDate } from "@/lib/validation";

export const CLIENT_STATUSES = ["lead", "onboarding", "active", "paused", "churned", "archived"] as const;

export const clientQuickSchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(160),
  industry: optionalText(120),
  primaryContactName: optionalText(120),
  email: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined))
    .pipe(z.email("Enter a valid email").optional()),
  phone: optionalText(40),
  status: z.enum(CLIENT_STATUSES),
  accountManagerId: optionalUuid,
  startDate: optionalDate,
});

export type ClientQuickInput = z.input<typeof clientQuickSchema>;
