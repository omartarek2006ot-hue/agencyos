import { z } from "zod";
import { optionalDate, optionalText } from "@/lib/validation";
import { EMPLOYMENT_TYPES } from "@/features/settings/schema";

export const AVAILABILITY = ["available", "busy", "on_leave", "unavailable"] as const;
export type Availability = (typeof AVAILABILITY)[number];

export const AVAILABILITY_LABELS: Record<Availability, string> = {
  available: "Available",
  busy: "Busy (limited capacity)",
  on_leave: "On leave",
  unavailable: "Unavailable",
};

export const availabilitySchema = z
  .object({
    availability: z.enum(AVAILABILITY),
    availabilityNote: optionalText(200),
    availableFrom: optionalDate,
  });

export const memberProfileSchema = z.object({
  jobTitle: optionalText(120),
  department: optionalText(120),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  weeklyCapacityHours: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d)?$/, "Enter hours like 40 or 37.5")
    .refine((v) => Number(v) <= 168, "A week has 168 hours"),
});

export type AvailabilityInput = z.input<typeof availabilitySchema>;
export type MemberProfileInput = z.input<typeof memberProfileSchema>;

export const TEAM_SORTS = ["name", "workload", "tasks"] as const;
