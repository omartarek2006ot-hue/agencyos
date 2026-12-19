import { z } from "zod";
import { ROLES } from "@/lib/auth/permissions";
import { optionalText, optionalUuid } from "@/lib/validation";

export const EMPLOYMENT_TYPES = ["employee", "freelancer", "contractor", "external"] as const;

export const addMemberSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter the person's name").max(120),
    email: z.email("Enter a valid email").trim().toLowerCase(),
    role: z.enum(ROLES),
    jobTitle: optionalText(120),
    department: optionalText(120),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    clientId: optionalUuid,
  })
  .refine((v) => v.role !== "client" || !!v.clientId, { message: "Choose the client this user belongs to", path: ["clientId"] });

export const updateMemberSchema = z.object({
  memberId: z.uuid(),
  role: z.enum(ROLES).optional(),
  status: z.enum(["active", "suspended"]).optional(),
});

export const orgSettingsSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  tagline: optionalText(160),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  timezone: z.string().min(1).max(64).refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone"),
});

export const profileSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your name").max(120),
  phone: optionalText(40),
});

export type AddMemberInput = z.input<typeof addMemberSchema>;
export type OrgSettingsInput = z.input<typeof orgSettingsSchema>;
export type ProfileInput = z.input<typeof profileSchema>;
