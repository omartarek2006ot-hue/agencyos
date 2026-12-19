import "server-only";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate } from "@/lib/tz";
import { GOLD, MUTED, PdfWriter } from "@/lib/pdf/writer";
import { PAYMENT_METHOD_LABEL } from "@/features/finance/schema";
import { INVOICE_STATUS_LABEL } from "./schema";
import type { InvoiceDetail } from "./queries";

type PrintContext = {
  org: { name: string; tagline: string | null };
  profile: { billing_email: string | null; billing_address: string | null; tax_registration_number: string | null } | null;
};

/** Renders an invoice to PDF from the database-computed figures (no arithmetic here). */
export async function renderInvoicePdf(inv: InvoiceDetail, pc: PrintContext): Promise<Uint8Array> {
  const w = await PdfWriter.create(`Invoice ${inv.invoice_number}`, `${pc.org.name} · ${inv.invoice_number}`);
  const money = (v: string) => formatMoney(v, inv.currency);

  // Header
  w.text(pc.org.name, { size: 18, bold: true });
  if (pc.org.tagline) w.text(pc.org.tagline, { size: 9, color: MUTED });
  w.gap(10);
  const top = w.y;
  w.text("INVOICE", { size: 22, bold: true, color: GOLD });
  w.text(inv.invoice_number, { size: 11, bold: true });
  w.text(`Status: ${INVOICE_STATUS_LABEL[inv.status as keyof typeof INVOICE_STATUS_LABEL] ?? inv.status}`, { size: 9, color: MUTED });
  const after = w.y;
  w.y = top;
  const right = w.margin + w.width * 0.55;
  w.pairs([
    ["Invoice date", formatDate(inv.issue_date)],
    ["Due date", formatDate(inv.due_date)],
    ["Currency", inv.currency],
    ...(inv.project ? [["Project", inv.project.name] as [string, string]] : []),
  ], { x: right, width: w.width * 0.45, size: 9 });
  w.y = Math.min(w.y, after);
  w.gap(12);

  // Bill to
  w.text("BILL TO", { size: 8, bold: true, color: MUTED });
  w.text(inv.client?.name ?? "—", { size: 11, bold: true });
  const address = pc.profile?.billing_address ?? inv.client?.address;
  const email = pc.profile?.billing_email ?? inv.client?.email;
  if (address) w.text(address, { size: 9 });
  if (email) w.text(email, { size: 9 });
  if (pc.profile?.tax_registration_number) w.text(`Tax registration: ${pc.profile.tax_registration_number}`, { size: 9 });
  w.gap(14);

  // Lines
  w.table(
    [
      { label: "Description", width: 0.46 },
      { label: "Qty", width: 0.1, align: "right" },
      { label: "Unit price", width: 0.16, align: "right" },
      { label: "Tax", width: 0.1, align: "right" },
      { label: "Amount", width: 0.18, align: "right" },
    ],
    inv.items.map((i) => [
      i.description,
      toDecimal(i.quantity).toString(),
      money(i.unit_price),
      `${toDecimal(i.tax_rate).toString()}%`,
      money(i.line_subtotal),
    ]),
    { size: 9 },
  );

  // Totals
  const totals: [string, string][] = [["Subtotal", money(inv.subtotal)], ["Tax", money(inv.tax_total)]];
  if (!toDecimal(inv.discount_amount).isZero()) totals.push(["Discount", `-${money(inv.discount_amount)}`]);
  totals.push(["Total", money(inv.total)]);
  if (!toDecimal(inv.amount_paid).isZero()) totals.push(["Paid", `-${money(inv.amount_paid)}`]);
  totals.push(["Balance due", money(inv.balance_due)]);
  w.ensure(totals.length * 15 + 10);
  w.pairs(totals, { x: w.margin + w.width * 0.55, width: w.width * 0.45, boldLast: true });
  w.gap(10);

  const payments = inv.payments.filter((p) => !p.voided_at);
  if (payments.length) {
    w.text("PAYMENTS RECEIVED", { size: 8, bold: true, color: MUTED });
    w.table(
      [{ label: "Date", width: 0.2 }, { label: "Method", width: 0.25 }, { label: "Reference", width: 0.35 }, { label: "Amount", width: 0.2, align: "right" }],
      payments.map((p) => [formatDate(p.paid_at), PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? p.method, p.reference ?? "", money(p.amount)]),
      { size: 8.5 },
    );
  }
  if (inv.terms) { w.text("PAYMENT TERMS", { size: 8, bold: true, color: MUTED }); w.text(inv.terms, { size: 9 }); w.gap(6); }
  if (inv.notes) { w.text("NOTES", { size: 8, bold: true, color: MUTED }); w.text(inv.notes, { size: 9 }); }
  if (inv.status === "cancelled") { w.gap(8); w.text(`CANCELLED${inv.cancel_reason ? `: ${inv.cancel_reason}` : ""}`, { size: 10, bold: true, color: GOLD }); }
  if (inv.status === "draft") { w.gap(8); w.text("DRAFT — not yet issued. Figures may change.", { size: 10, bold: true, color: GOLD }); }
  return w.save();
}
