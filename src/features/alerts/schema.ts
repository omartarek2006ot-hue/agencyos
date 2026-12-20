import { z } from "zod";

export const ALERT_KINDS = [
  "budget_warning", "budget_overrun", "low_roas", "negative_profit", "overdue_invoice", "unverified_revenue", "platform_overclaim", "sync_failure", "token_expiring",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const SEVERITIES = ["info", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_TONE: Record<Severity, "info" | "warning" | "danger"> = { info: "info", warning: "warning", critical: "danger" };

/** How each rule's numbers are read. `min` is the second number (null when the rule has none). */
export const RULE_META: Record<AlertKind, { label: string; description: string; threshold: { label: string; unit: string; integer?: boolean } | null; min: { label: string } | null }> = {
  budget_warning: { label: "Budget nearly spent", description: "A campaign has spent this share of its approved budget.", threshold: { label: "Spent", unit: "% of budget" }, min: null },
  budget_overrun: { label: "Budget overrun", description: "A campaign has spent more than this share of its approved budget.", threshold: { label: "Spent", unit: "% of budget" }, min: null },
  low_roas: { label: "Low ROAS", description: "Return on ad spend (from client-reported sales) is below the threshold once enough has been spent.", threshold: { label: "ROAS below", unit: "×" }, min: { label: "After ad spend of" } },
  negative_profit: { label: "Loss on a completed campaign", description: "A completed campaign's costs exceed its revenue.", threshold: null, min: null },
  overdue_invoice: { label: "Overdue invoice", description: "An invoice is past its due date by more than this many days.", threshold: { label: "Days overdue", unit: "days", integer: true }, min: null },
  unverified_revenue: { label: "Unverified sales", description: "Client-reported sales have stayed unverified for longer than this.", threshold: { label: "Older than", unit: "days", integer: true }, min: null },
  platform_overclaim: { label: "Platforms over-claim sales", description: "Ad platforms together report more revenue than the client actually recorded, by more than this share.", threshold: { label: "Above sales by", unit: "%" }, min: { label: "When platform value is at least" } },
  sync_failure: { label: "Platform sync failed", description: "An ad account sync failed after all retries.", threshold: null, min: null },
  token_expiring: { label: "Platform access expiring", description: "A platform login expires within this many days.", threshold: { label: "Expires within", unit: "days", integer: true }, min: null },
};

const num = (label: string) => z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, `${label} must be a number like 90 or 1.5`);

export const ruleSchema = z.object({
  kind: z.enum(ALERT_KINDS),
  enabled: z.boolean(),
  threshold: num("Threshold"),
  minAmount: num("Minimum"),
}).superRefine((v, ctx) => {
  const meta = RULE_META[v.kind].threshold;
  if (meta?.integer && !/^\d+$/.test(v.threshold)) ctx.addIssue({ code: "custom", path: ["threshold"], message: "Use whole days" });
  if (meta?.unit.startsWith("%") && Number(v.threshold) > 1000) ctx.addIssue({ code: "custom", path: ["threshold"], message: "At most 1000%" });
});
export type RuleInput = z.input<typeof ruleSchema>;

export const webhookSchema = z.object({
  url: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  enabled: z.boolean(),
  minSeverity: z.enum(SEVERITIES),
});
export type WebhookInput = z.input<typeof webhookSchema>;
