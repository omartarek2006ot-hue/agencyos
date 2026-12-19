import { z } from "zod";
import { optionalDate, optionalText, optionalUuid } from "@/lib/validation";

export const EVENT_TYPES = [
  "meeting", "deadline", "campaign_launch", "photo_session", "video_production",
  "content_publishing", "client_approval", "other",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  meeting: "Meeting",
  deadline: "Deadline",
  campaign_launch: "Campaign launch",
  photo_session: "Photography session",
  video_production: "Video production",
  content_publishing: "Content publishing",
  client_approval: "Client approval",
  other: "Other",
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 09:30");
const optionalTime = z.string().optional().transform((v) => (v ? v : undefined)).pipe(time.optional());

/**
 * Times are wall-clock values in the organization's time zone; the server
 * converts them to instants. All-day events span `date`..`endDate` inclusive.
 */
export const eventSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a title").max(200),
    type: z.enum(EVENT_TYPES),
    allDay: z.boolean(),
    date: z.iso.date("Choose a date"),
    endDate: optionalDate,
    startTime: optionalTime,
    endTime: optionalTime,
    location: optionalText(200),
    clientId: optionalUuid,
    projectId: optionalUuid,
    attendeeIds: z.array(z.uuid()).max(50, "Up to 50 attendees"),
    description: optionalText(5000),
  })
  .superRefine((v, ctx) => {
    if (v.allDay) {
      if (v.endDate && v.endDate < v.date) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The end date must be on or after the start date" });
      return;
    }
    if (!v.startTime) ctx.addIssue({ code: "custom", path: ["startTime"], message: "Enter a start time" });
    if (v.startTime && v.endTime && v.endTime <= v.startTime) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "The end time must be after the start time" });
    }
  });

export type EventInput = z.input<typeof eventSchema>;

export const CAL_LAYERS = ["events", "tasks", "projects", "studio"] as const;
export type CalLayer = (typeof CAL_LAYERS)[number];
