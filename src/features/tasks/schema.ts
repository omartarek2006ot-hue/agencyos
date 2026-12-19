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

/** Full create/edit form. */
export const taskSchema = taskQuickSchema
  .extend({ startDate: optionalDate })
  .refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, {
    message: "Due date must be on or after the start date",
    path: ["dueDate"],
  });
export type TaskInput = z.input<typeof taskSchema>;

export const TASK_SORTS = ["title", "status", "priority", "due_date", "created_at", "updated_at"] as const;
export const DUE_FILTERS = ["overdue", "today", "week", "none"] as const;

export function taskStatusLabel(s: string) {
  return s === "todo" ? "To Do" : s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
