import { z } from "zod";
import { isValidAmount, toDecimal } from "@/lib/money";
import { currencyCode, optionalAmount, optionalText, optionalUuid } from "@/lib/validation";
import { PAYMENT_METHODS } from "@/features/finance/schema";

export const INVOICE_STATUSES = ["draft", "sent", "partially_paid", "paid", "overdue", "cancelled"] as const;
export const INVOICE_STATUS_LABEL: Record<(typeof INVOICE_STATUSES)[number], string> = {
  draft: "Draft", sent: "Sent", partially_paid: "Partially paid", paid: "Paid", overdue: "Overdue", cancelled: "Cancelled",
};

const date = (label: string) => z.string().min(1, `${label} is required`).pipe(z.iso.date("Enter a valid date"));

export const invoiceItemSchema = z.object({
  description: z.string().trim().min(1, "Describe the item").max(500),
  quantity: z.string().trim().min(1, "Required").transform((v) => v.replace(/,/g, ""))
    .refine((v) => isValidAmount(v, { scale: 3 }) && toDecimal(v).greaterThan(0), "Quantity > 0, up to 3 decimals"),
  unitPrice: z.string().trim().min(1, "Required").transform((v) => v.replace(/,/g, ""))
    .refine((v) => isValidAmount(v), "Enter a price like 1500 or 1500.50"),
  taxRate: z.string().trim().transform((v) => (v ? v : "0"))
    .refine((v) => isValidAmount(v, { scale: 3 }) && toDecimal(v).lessThanOrEqualTo(100), "0–100"),
});

export const invoiceSchema = z
  .object({
    clientId: z.uuid("Choose a client"),
    projectId: optionalUuid,
    issueDate: date("Invoice date"),
    dueDate: date("Due date"),
    currency: currencyCode,
    discount: optionalAmount,
    notes: optionalText(2000),
    terms: optionalText(2000),
    items: z.array(invoiceItemSchema).min(1, "Add at least one line item").max(100, "Up to 100 line items"),
  })
  .refine((v) => v.dueDate >= v.issueDate, { message: "Due date must be on or after the invoice date", path: ["dueDate"] });
export type InvoiceInput = z.input<typeof invoiceSchema>;

export const paymentSchema = z.object({
  amount: z.string().trim().min(1, "Amount is required").transform((v) => v.replace(/,/g, ""))
    .refine((v) => isValidAmount(v) && toDecimal(v).greaterThan(0), "Enter an amount greater than zero"),
  paidAt: date("Payment date"),
  method: z.enum(PAYMENT_METHODS),
  reference: optionalText(120),
  notes: optionalText(500),
});
export type PaymentInput = z.input<typeof paymentSchema>;

export const reasonSchema = z.object({ reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500) });
export type ReasonInput = z.input<typeof reasonSchema>;

/** Client-side preview of DB-computed totals (the database stays the source of truth). */
export function previewTotals(items: { quantity?: string; unitPrice?: string; taxRate?: string }[], discount?: string) {
  let sub = toDecimal(0);
  let tax = toDecimal(0);
  for (const it of items) {
    const q = isValidAmount(it.quantity ?? "", { scale: 3 }) ? toDecimal(it.quantity) : toDecimal(0);
    const p = isValidAmount(it.unitPrice ?? "") ? toDecimal(it.unitPrice) : toDecimal(0);
    const r = isValidAmount(it.taxRate ?? "", { scale: 3 }) ? toDecimal(it.taxRate) : toDecimal(0);
    const line = q.times(p).toDecimalPlaces(2);
    sub = sub.plus(line);
    tax = tax.plus(line.times(r).div(100).toDecimalPlaces(2));
  }
  const d = discount && isValidAmount(discount) ? toDecimal(discount) : toDecimal(0);
  const total = sub.plus(tax).minus(d);
  return { subtotal: sub, tax, discount: d, total: total.isNegative() ? toDecimal(0) : total };
}
