import { z } from "zod";
import { isValidAmount, toDecimal } from "@/lib/money";
import { currencyCode, optionalAmount, optionalText, optionalUuid } from "@/lib/validation";

export const REVENUE_SOURCES = ["client_reported", "ecommerce_store", "pos_system", "crm", "bank_statement", "other"] as const;
export const ATTRIBUTION_STATUSES = ["attributed", "partially_attributed", "unattributed"] as const;
export const VERIFICATION_STATUSES = ["unverified", "verified", "disputed"] as const;
export const EXPENSE_CATEGORIES = [
  "advertising", "photography", "videography", "graphic_design", "editing",
  "influencers", "agency_fees", "production", "transportation", "other",
] as const;
export const EXPENSE_PAYMENT_STATUSES = ["unpaid", "partially_paid", "paid"] as const;
export const EXPENSE_BEARERS = ["client", "agency"] as const;
export const AD_PLATFORMS = ["meta", "google", "tiktok", "snapchat", "linkedin", "x", "other"] as const;
export const PAYMENT_METHODS = ["bank_transfer", "cash", "card", "cheque", "instapay", "wallet", "other"] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export type AdPlatform = (typeof AD_PLATFORMS)[number];

export const REVENUE_SOURCE_LABEL: Record<(typeof REVENUE_SOURCES)[number], string> = {
  client_reported: "Client-reported", ecommerce_store: "E-commerce store", pos_system: "POS system",
  crm: "CRM", bank_statement: "Bank statement", other: "Other",
};
export const ATTRIBUTION_LABEL: Record<(typeof ATTRIBUTION_STATUSES)[number], string> = {
  attributed: "Attributed", partially_attributed: "Partially attributed", unattributed: "Unattributed",
};
export const VERIFICATION_LABEL: Record<(typeof VERIFICATION_STATUSES)[number], string> = {
  unverified: "Unverified", verified: "Verified", disputed: "Disputed",
};
export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  advertising: "Advertising", photography: "Photography", videography: "Videography", graphic_design: "Graphic design",
  editing: "Editing", influencers: "Influencers", agency_fees: "Agency fees", production: "Production",
  transportation: "Transportation", other: "Other expenses",
};
/** How categories roll up into the investment formula's buckets. */
export const CATEGORY_BUCKET: Record<ExpenseCategory, "adSpend" | "production" | "influencer" | "agencyFees" | "other"> = {
  advertising: "adSpend", photography: "production", videography: "production", graphic_design: "production",
  editing: "production", production: "production", transportation: "production", influencers: "influencer",
  agency_fees: "agencyFees", other: "other",
};
export const PLATFORM_LABEL: Record<AdPlatform, string> = {
  meta: "Meta", google: "Google Ads", tiktok: "TikTok", snapchat: "Snapchat", linkedin: "LinkedIn", x: "X", other: "Other",
};
export const PAYMENT_METHOD_LABEL: Record<(typeof PAYMENT_METHODS)[number], string> = {
  bank_transfer: "Bank transfer", cash: "Cash", card: "Card", cheque: "Cheque", instapay: "InstaPay", wallet: "Mobile wallet", other: "Other",
};

const requiredAmount = (label = "Amount") =>
  z.string().trim().min(1, `${label} is required`).transform((v) => v.replace(/,/g, ""))
    .refine((v) => isValidAmount(v), "Enter an amount like 15000 or 15000.50")
    .refine((v) => !isValidAmount(v) || toDecimal(v).greaterThan(0), `${label} must be greater than zero`);

const requiredDate = (label: string) => z.string().min(1, `${label} is required`).pipe(z.iso.date("Enter a valid date"));

const optionalCount = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/,/g, "") : undefined))
  .refine((v) => v === undefined || /^\d{1,9}$/.test(v), "Enter a whole number");

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.string().optional().transform((v) => (v ? v : undefined)).pipe(z.enum(values).optional());

export const revenueSchema = z
  .object({
    clientId: z.uuid("Choose a client"),
    campaignId: optionalUuid,
    revenueDate: requiredDate("Date"),
    amount: requiredAmount(),
    refundAmount: optionalAmount,
    currency: currencyCode,
    source: z.enum(REVENUE_SOURCES),
    attributionStatus: z.enum(ATTRIBUTION_STATUSES),
    adPlatform: optionalEnum(AD_PLATFORMS),
    orderReference: optionalText(120),
    ordersCount: optionalCount,
    newCustomers: optionalCount,
    verificationStatus: z.enum(VERIFICATION_STATUSES),
    description: optionalText(500),
  })
  .refine((v) => !v.refundAmount || !isValidAmount(v.amount) || toDecimal(v.refundAmount).lessThanOrEqualTo(toDecimal(v.amount)), {
    message: "Refunds cannot exceed the amount", path: ["refundAmount"],
  })
  .refine((v) => v.attributionStatus === "unattributed" || !!v.campaignId, {
    message: "Attributed revenue must be linked to a campaign", path: ["campaignId"],
  });
export type RevenueInput = z.input<typeof revenueSchema>;

/** Fields that stay editable after recording (classification only — never amounts). */
export const revenueClassifySchema = z.object({
  source: z.enum(REVENUE_SOURCES),
  attributionStatus: z.enum(ATTRIBUTION_STATUSES),
  adPlatform: optionalEnum(AD_PLATFORMS),
  orderReference: optionalText(120),
  ordersCount: optionalCount,
  newCustomers: optionalCount,
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  description: optionalText(500),
});
export type RevenueClassifyInput = z.input<typeof revenueClassifySchema>;

export const expenseSchema = z
  .object({
    clientId: optionalUuid,
    campaignId: optionalUuid,
    category: z.enum(EXPENSE_CATEGORIES),
    expenseDate: requiredDate("Date"),
    amount: requiredAmount(),
    currency: currencyCode,
    description: z.string().trim().min(1, "Description is required").max(500),
    vendor: optionalText(160),
    paidBy: z.enum(EXPENSE_BEARERS),
    paymentStatus: z.enum(EXPENSE_PAYMENT_STATUSES),
    paymentMethod: optionalEnum(PAYMENT_METHODS),
    adPlatform: optionalEnum(AD_PLATFORMS),
    receiptPath: z.string().max(500).optional().transform((v) => (v ? v : undefined)),
    receiptName: optionalText(255),
  })
  .refine((v) => !!v.clientId || v.paidBy === "agency", { message: "Internal expenses are paid by MUSE", path: ["paidBy"] })
  .refine((v) => !v.campaignId || !!v.clientId, { message: "Choose the campaign's client", path: ["clientId"] })
  .refine((v) => !v.adPlatform || v.category === "advertising", { message: "Only advertising has a platform", path: ["adPlatform"] });
export type ExpenseInput = z.input<typeof expenseSchema>;

export const expenseUpdateSchema = z.object({
  description: z.string().trim().min(1, "Description is required").max(500),
  vendor: optionalText(160),
  paidBy: z.enum(EXPENSE_BEARERS),
  paymentStatus: z.enum(EXPENSE_PAYMENT_STATUSES),
  paymentMethod: optionalEnum(PAYMENT_METHODS),
});
export type ExpenseUpdateInput = z.input<typeof expenseUpdateSchema>;

export const voidSchema = z.object({ reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500) });
export type VoidInput = z.input<typeof voidSchema>;

export const adjustmentSchema = z.object({
  kind: z.enum(["correction", "refund"]),
  amount: z.string().trim().min(1, "Amount is required").transform((v) => v.replace(/,/g, ""))
    .refine((v) => isValidAmount(v, { allowNegative: true }), "Enter an amount like 250 or -250.50")
    .refine((v) => !isValidAmount(v, { allowNegative: true }) || !toDecimal(v).isZero(), "Amount cannot be zero"),
  date: requiredDate("Date"),
  reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500),
}).refine((v) => v.kind !== "refund" || !isValidAmount(v.amount, { allowNegative: true }) || toDecimal(v.amount).greaterThan(0), {
  message: "Refunds are positive amounts", path: ["amount"],
});
export type AdjustmentInput = z.input<typeof adjustmentSchema>;

export const rateSchema = z.object({
  currency: currencyCode,
  rate: z.string().trim().min(1, "Rate is required")
    .refine((v) => isValidAmount(v, { scale: 8 }), "Enter a rate like 48.25 (up to 8 decimals)")
    .refine((v) => !isValidAmount(v, { scale: 8 }) || toDecimal(v).greaterThan(0), "Rate must be greater than zero"),
  effectiveDate: requiredDate("Effective date"),
  source: optionalText(80),
  notes: optionalText(500),
});
export type RateInput = z.input<typeof rateSchema>;

const budgetAmount = optionalAmount;
export const budgetSchema = z.object({
  currency: currencyCode,
  approvedBudget: budgetAmount,
  expectedRevenue: budgetAmount,
  expectedAdSpend: budgetAmount,
  expectedProduction: budgetAmount,
  expectedInfluencer: budgetAmount,
  expectedAgencyFees: budgetAmount,
  expectedOther: budgetAmount,
  notes: optionalText(2000),
});
export type BudgetInput = z.input<typeof budgetSchema>;

const countRequired = z.string().trim().transform((v) => (v ? v.replace(/,/g, "") : "0")).refine((v) => /^\d{1,12}$/.test(v), "Enter a whole number");
export const performanceSchema = z.object({
  platform: z.enum(AD_PLATFORMS),
  date: requiredDate("Date"),
  externalCampaignId: optionalText(120),
  impressions: countRequired,
  reach: optionalCount,
  clicks: countRequired,
  conversions: z.string().trim().transform((v) => (v ? v.replace(/,/g, "") : "0")).refine((v) => isValidAmount(v), "Enter a number like 12 or 12.5"),
  leads: countRequired,
  reportedSpend: z.string().trim().transform((v) => (v ? v.replace(/,/g, "") : "0")).refine((v) => isValidAmount(v), "Enter an amount like 1500.00"),
  reportedConversionValue: optionalAmount,
  reportedRoas: z.string().trim().optional().transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || isValidAmount(v, { scale: 4 }), "Enter a number like 3.25"),
  currency: currencyCode,
  notes: optionalText(500),
}).refine((v) => BigInt(v.clicks) <= BigInt(v.impressions) || BigInt(v.impressions) === BigInt(0), {
  message: "Clicks cannot exceed impressions", path: ["clicks"],
});
export type PerformanceInput = z.input<typeof performanceSchema>;

export const profileSchema = z.object({
  billingCurrency: z.string().optional().transform((v) => (v ? v : undefined)).pipe(currencyCode.optional()),
  paymentTermsDays: z.string().trim().regex(/^\d{1,3}$/, "Enter days (0–365)").refine((v) => Number(v) <= 365, "Up to 365 days"),
  defaultTaxRate: z.string().trim().refine((v) => isValidAmount(v, { scale: 3 }) && toDecimal(v).lessThanOrEqualTo(100), "Enter a rate between 0 and 100"),
  taxRegistrationNumber: optionalText(60),
  billingEmail: z.string().trim().optional().transform((v) => (v ? v : undefined)).pipe(z.email("Enter a valid email").optional()),
  billingAddress: optionalText(500),
  notes: optionalText(2000),
});
export type ProfileInput = z.input<typeof profileSchema>;
