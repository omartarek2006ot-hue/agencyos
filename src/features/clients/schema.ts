import { z } from "zod";
import { optionalAmount, optionalDate, optionalText, optionalUuid } from "@/lib/validation";

export const CLIENT_STATUSES = ["lead", "onboarding", "active", "paused", "churned", "archived"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const SOCIAL_NETWORKS = ["instagram", "facebook", "tiktok", "linkedin", "x", "youtube", "snapchat"] as const;
export const SOCIAL_LABELS: Record<(typeof SOCIAL_NETWORKS)[number], string> = {
  instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", linkedin: "LinkedIn", x: "X (Twitter)", youtube: "YouTube", snapchat: "Snapchat",
};

export const SERVICES = [
  "Social media management", "Branding", "Photography", "Videography", "Digital advertising",
  "Marketing strategy", "Graphic design", "Influencer marketing", "Content creation", "Web design",
] as const;

export const CONTRACT_TYPES = ["retainer", "project", "hourly", "other"] as const;

const optionalEmail = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.toLowerCase() : undefined))
  .pipe(z.email("Enter a valid email").optional());

/** Website / social profile: a URL or a handle. URLs must be http(s). */
const optionalLink = z
  .string()
  .trim()
  .max(300)
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || !/^[a-z][a-z0-9+.-]*:/i.test(v) || /^https?:\/\//i.test(v), "Only http(s) links are allowed");

const optionalWebsite = optionalLink.transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v)).refine(
  (v) => v === undefined || URL.canParse(v),
  "Enter a valid website",
);

export const clientQuickSchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(160),
  industry: optionalText(120),
  primaryContactName: optionalText(120),
  email: optionalEmail,
  phone: optionalText(40),
  status: z.enum(CLIENT_STATUSES),
  accountManagerId: optionalUuid,
  startDate: optionalDate,
});
export type ClientQuickInput = z.input<typeof clientQuickSchema>;

export const clientSchema = clientQuickSchema
  .extend({
    address: optionalText(400),
    website: optionalWebsite,
    social: z.object(Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, optionalLink])) as Record<(typeof SOCIAL_NETWORKS)[number], typeof optionalLink>),
    services: z.array(z.string().trim().min(1).max(80)).max(30),
    contractType: z.enum(CONTRACT_TYPES).or(z.literal("")).optional().transform((v) => (v ? v : undefined)),
    contractValue: optionalAmount,
    contractCurrency: z.string().optional().transform((v) => (v ? v : undefined)).pipe(z.string().regex(/^[A-Z]{3}$/).optional()),
    contractStartDate: optionalDate,
    contractEndDate: optionalDate,
    notes: optionalText(5000),
  })
  .refine((v) => !v.contractStartDate || !v.contractEndDate || v.contractEndDate >= v.contractStartDate, {
    message: "Contract end must be on or after its start",
    path: ["contractEndDate"],
  })
  .refine((v) => !v.contractValue || !!v.contractCurrency, { message: "Choose the contract currency", path: ["contractCurrency"] });

export type ClientInput = z.input<typeof clientSchema>;
export type ClientValues = z.output<typeof clientSchema>;

export const clientStatusSchema = z.object({ id: z.uuid(), status: z.enum(CLIENT_STATUSES) });

/** Shape of `clients.social_accounts` (jsonb). Only known networks are stored. */
export function cleanSocial(social: Partial<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of SOCIAL_NETWORKS) {
    const v = social[n];
    if (typeof v === "string" && v.trim()) out[n] = v.trim();
  }
  return out;
}

/** Turns a stored handle or URL into a safe external link, or null. */
export function socialHref(network: string, value: string): string | null {
  if (/^https?:\/\//i.test(value)) return URL.canParse(value) ? value : null;
  const handle = value.replace(/^@/, "").replace(/[^\w.-]/g, "");
  if (!handle) return null;
  const base: Record<string, string> = {
    instagram: "https://instagram.com/", facebook: "https://facebook.com/", tiktok: "https://www.tiktok.com/@",
    linkedin: "https://www.linkedin.com/company/", x: "https://x.com/", youtube: "https://www.youtube.com/@", snapchat: "https://www.snapchat.com/add/",
  };
  return base[network] ? base[network] + handle : null;
}
