import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Receipt } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { InvoiceStatusBadge } from "@/components/shared/status";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate, formatInTz, isoDateInTz } from "@/lib/tz";
import { getInvoice, getInvoiceFormOptions } from "@/features/invoices/queries";
import { InvoiceActions, VoidPaymentButton } from "@/features/invoices/invoice-forms";
import { PAYMENT_METHOD_LABEL } from "@/features/finance/schema";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireContext("invoices.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const invoice = await getInvoice(ctx, id);
  if (!invoice) notFound();
  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const canWrite = ctx.permissions.has("invoices.write");
  const options = await getInvoiceFormOptions(ctx, today);
  const m = (v: string) => formatMoney(v, invoice.currency);
  const base = ctx.organization.base_currency;
  const live = invoice.status !== "cancelled" && invoice.status !== "draft";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <Link href="/finance/invoices" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> Invoices</Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-semibold tracking-tight md:text-[22px]">{invoice.invoice_number}</h1>
            <InvoiceStatusBadge status={invoice.status} />
          </div>
          <p className="mt-1 text-sm text-muted">
            {invoice.client ? <Link href={`/finance/clients/${invoice.client.id}`} className="hover:text-gold">{invoice.client.name}</Link> : "—"}
            {invoice.project && <> · <Link href={invoice.project.kind === "campaign" ? `/finance/campaigns/${invoice.project.id}` : `/projects/${invoice.project.id}`} className="hover:text-gold">{invoice.project.name}</Link></>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2"><InvoiceActions invoice={invoice} options={options} canWrite={canWrite} today={today} /></div>
      </div>

      {invoice.status === "cancelled" && (
        <p role="status" className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-muted">
          Cancelled {invoice.cancelled_at ? formatInTz(invoice.cancelled_at, tz, "date") : ""}{invoice.cancel_reason ? ` — ${invoice.cancel_reason}` : ""}. It no longer counts as outstanding.
        </p>
      )}
      {invoice.status === "draft" && (
        <p role="status" className="rounded-md border border-gold/30 bg-gold-soft px-3 py-2 text-[13px] text-gold">
          Draft — not yet issued. It does not count toward agency revenue or outstanding balances until you issue it.
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardHeader><CardTitle>Line items</CardTitle></CardHeader>
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">Description</TH>
                <TH className="text-right">Qty</TH>
                <TH className="hidden text-right sm:table-cell">Unit price</TH>
                <TH className="hidden text-right sm:table-cell">Tax</TH>
                <TH className="pr-5 text-right">Amount</TH>
              </TR>
            </THead>
            <TBody>
              {invoice.items.map((i) => (
                <TR key={i.id}>
                  <TD className="pl-5 text-[13px]">{i.description}</TD>
                  <TD className="tabular text-right text-[13px]">{toDecimal(i.quantity).toString()}</TD>
                  <TD className="tabular hidden text-right text-[13px] sm:table-cell">{m(i.unit_price)}</TD>
                  <TD className="tabular hidden text-right text-[13px] text-muted sm:table-cell">{toDecimal(i.tax_rate).toString()}%</TD>
                  <TD className="tabular pr-5 text-right text-[13px]">{m(i.line_subtotal)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <CardContent className="flex justify-end border-t border-border pt-4">
            <dl className="grid w-full max-w-xs grid-cols-2 gap-y-1 text-[13px]">
              <dt className="text-muted">Subtotal</dt><dd className="tabular text-right">{m(invoice.subtotal)}</dd>
              <dt className="text-muted">Tax</dt><dd className="tabular text-right">{m(invoice.tax_total)}</dd>
              {!toDecimal(invoice.discount_amount).isZero() && <><dt className="text-muted">Discount</dt><dd className="tabular text-right">−{m(invoice.discount_amount)}</dd></>}
              <dt className="border-t border-border pt-1 font-medium">Total</dt><dd className="tabular border-t border-border pt-1 text-right font-semibold">{m(invoice.total)}</dd>
              {live && <><dt className="text-muted">Paid</dt><dd className="tabular text-right">{toDecimal(invoice.amount_paid).isZero() ? m(invoice.amount_paid) : <>−{m(invoice.amount_paid)}</>}</dd></>}
              {live && <><dt className="font-medium">Balance due</dt><dd className={`tabular text-right font-semibold ${invoice.status === "overdue" ? "text-danger" : ""}`}>{m(invoice.balance_due)}</dd></>}
            </dl>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-y-2 text-[13px]">
              <dt className="text-muted">Invoice date</dt><dd className="tabular text-right">{formatDate(invoice.issue_date)}</dd>
              <dt className="text-muted">Due date</dt><dd className={`tabular text-right ${invoice.status === "overdue" ? "text-danger" : ""}`}>{formatDate(invoice.due_date)}</dd>
              <dt className="text-muted">Currency</dt><dd className="text-right">{invoice.currency}</dd>
              {invoice.currency !== base && <><dt className="text-muted">Rate to {base}</dt><dd className="tabular text-right">{invoice.exchange_rate}{invoice.status === "draft" ? " (until issued)" : ""}</dd></>}
              {invoice.currency !== base && <><dt className="text-muted">Total in {base}</dt><dd className="tabular text-right">{formatMoney(invoice.total_base, base)}</dd></>}
              {invoice.sent_at && <><dt className="text-muted">Issued</dt><dd className="tabular text-right">{formatInTz(invoice.sent_at, tz, "date")}</dd></>}
            </dl>
            {invoice.terms && <div className="mt-4"><p className="text-xs text-muted">Payment terms</p><p className="mt-0.5 text-[13px] whitespace-pre-line">{invoice.terms}</p></div>}
            {invoice.notes && <div className="mt-3"><p className="text-xs text-muted">Notes</p><p className="mt-0.5 text-[13px] whitespace-pre-line">{invoice.notes}</p></div>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Payments</CardTitle></CardHeader>
        {invoice.payments.length === 0 ? (
          <EmptyState compact icon={Receipt} title="No payments recorded"
            description={invoice.status === "draft" ? "Issue the invoice before recording payments." : "Record partial or full payments as they arrive."} />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">Date</TH><TH>Method</TH><TH className="hidden sm:table-cell">Reference</TH>
                <TH className="text-right">Amount</TH>{canWrite && <TH className="w-24 pr-5"><span className="sr-only">Actions</span></TH>}
              </TR>
            </THead>
            <TBody>
              {invoice.payments.map((p) => (
                <TR key={p.id} className={p.voided_at ? "opacity-60" : undefined}>
                  <TD className="tabular pl-5 text-[13px]">{formatDate(p.paid_at)}</TD>
                  <TD className="text-[13px]">
                    {PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? p.method}
                    {p.voided_at && <span className="block text-xs text-danger">Voided: {p.void_reason}</span>}
                  </TD>
                  <TD className="hidden text-[13px] text-muted sm:table-cell">{p.reference ?? "—"}</TD>
                  <TD className={`tabular text-right text-[13px] ${p.voided_at ? "line-through" : ""}`}>{formatMoney(p.amount, p.currency)}</TD>
                  {canWrite && <TD className="pr-5 text-right">{!p.voided_at && <VoidPaymentButton paymentId={p.id} label={`${formatMoney(p.amount, p.currency)} on ${formatDate(p.paid_at)}`} />}</TD>}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
