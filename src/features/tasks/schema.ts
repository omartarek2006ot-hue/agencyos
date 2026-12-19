import { z } from "zod";
import { optionalDate, optionalText, optionalUuid } from "@/lib/validation";
import { PRIORITIES } from "@/features/projects/schema";

export const TASK_STATUSES = ["todo", "in_progress", "in_review", "completed", "blocked"] as const;

export const taskQuickSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(240),
  projectId: optionalUuid,
  clientId: optionalUuid,
  assigneeId: optionalUuid,
  status: z.enum(TASK_STATUSES),
  priority: z.enum(PRIORITIES),
  dueDate: optionalDate,
  estimatedHours: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || /^\d{1,4}(\.\d)?$/.test(v), "Use a number like 2 or 2.5"),
  description: optionalText(4000),
});

export type TaskQuickInput = z.input<typeof taskQuickSchema>;
