"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { addDays, format, parseISO } from "date-fns";
import { Ban, Download, FilePlus2, Pencil, Plus, Save, Send, Trash2, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/tz";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL } from "@/features/finance/schema";
import { invoiceSchema, paymentSchema, previewTotals, reasonSchema, type InvoiceInput, type PaymentInput, type ReasonInput } from "./schema";
import { cancelInvoice, deleteDraftInvoice, issueInvoice, recordPayment, saveInvoice, voidPayment } from "./actions";
import type { InvoiceDetail, InvoiceFormOptions } from "./queries";

const blankItem = (taxRate = "0") => ({ description: "", quantity: "1", unitPrice: "", taxRate });

function plusDays(date: string, days: number) {
  try { return format(addDays(parseISO(date), days), "yyyy-MM-dd"); } catch { return date; }
}

function InvoiceForm({ options, invoice, defaults, onDone }: {
  options: InvoiceFormOptions; invoice?: InvoiceDetail; defaults?: { clientId?: string; projectId?: string }; onDone: () => void;
}) {
  const router = useRouter();
  const startClient = invoice?.client?.id ?? defaults?.clientId ?? "";
  const profile = startClient ? options.profiles[startClient] : undefined;
  const form = useForm<InvoiceInput>({
    resolver: zodResolver(invoiceSchema) as never,
    defaultValues: invoice ? {
      clientId: invoice.client?.id ?? "", projectId: invoice.project?.id ?? "", issueDate: invoice.issue_date, dueDate: invoice.due_date,
      currency: invoice.currency, discount: invoice.discount_amount === "0.00" ? "" : invoice.discount_amount, notes: invoice.notes ?? "", terms: invoice.terms ?? "",
      items: invoice.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unit_price, taxRate: i.tax_rate })),
    } : {
      clientId: startClient, projectId: defaults?.projectId ?? "", issueDate: options.today,
      dueDate: plusDays(options.today, profile?.payment_terms_days ?? 30),
      currency: profile?.billing_currency ?? options.baseCurrency, discount: "", notes: "", terms: "",
      items: [blankItem(profile?.default_tax_rate ?? "14")],
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "items" });
  const { submit, serverError } = useActionSubmit(form, (v) => saveInvoice(invoice?.id ?? null, v), (data) => {
    onDone();
    if (!invoice) router.push(`/finance/invoices/${data.id}`);
  });
  const e = form.formState.errors;
  const clientId = useWatch({ control: form.control, name: "clientId" });
  const items = useWatch({ control: form.control, name: "items" }) ?? [];
  const discount = useWatch({ control: form.control, name: "discount" });
  const currency = useWatch({ control: form.control, name: "currency" });
  const totals = previewTotals(items, discount);
  const projects = options.projects.filter((p) => p.client_id === clientId);

  return (
    <DialogContent className="max-w-3xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{invoice ? `Edit ${invoice.invoice_number}` : "New invoice"}</DialogTitle>
          <DialogDescription>
            MUSE&apos;s billing to the client. Saved as a draft; once issued, an invoice is locked and can only be paid or cancelled.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField id="iv-client" label="Client" error={e.clientId?.message} required>
              <NativeSelect {...form.register("clientId", {
                onChange: (ev) => {
                  form.setValue("projectId", "");
                  const p = options.profiles[ev.target.value];
                  if (p && !invoice) {
                    if (p.billing_currency) form.setValue("currency", p.billing_currency);
                    form.setValue("dueDate", plusDays(form.getValues("issueDate"), p.payment_terms_days));
                  }
                },
              })}>
                <option value="">Select a client…</option>
                {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="iv-project" label="Project / campaign" error={e.projectId?.message}>
              <NativeSelect disabled={!clientId} {...form.register("projectId")}>
                <option value="">None</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === "campaign" ? " (campaign)" : ""}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="iv-currency" label="Currency" error={e.currency?.message}>
              <NativeSelect {...form.register("currency")}>
                {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="iv-issue" label="Invoice date" error={e.issueDate?.message} required>
              <Input type="date" {...form.register("issueDate")} />
            </FormField>
            <FormField id="iv-due" label="Due date" error={e.dueDate?.message} required>
              <Input type="date" {...form.register("dueDate")} />
            </FormField>
            <FormField id="iv-discount" label="Discount" error={e.discount?.message} hint="Fixed amount, after tax">
              <Input inputMode="decimal" placeholder="0.00" {...form.register("discount")} />
            </FormField>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-foreground/90">Line items</legend>
            <div className="hidden grid-cols-[1fr_5rem_7rem_4.5rem_2rem] gap-2 px-0.5 pb-1 text-[11px] tracking-wide text-muted uppercase sm:grid">
              <span>Description</span><span>Qty</span><span>Unit price</span><span>Tax %</span><span />
            </div>
            <ul className="flex flex-col gap-2">
              {fields.map((f, i) => {
                const ie = e.items?.[i];
                return (
                  <li key={f.id} className="grid grid-cols-[1fr_5rem_7rem_4.5rem_2rem] items-start gap-2 max-sm:grid-cols-[1fr_1fr_2rem] max-sm:rounded-md max-sm:border max-sm:border-border max-sm:p-2">
                    <div className="max-sm:col-span-3">
                      <Input aria-label={`Item ${i + 1} description`} placeholder="Description" maxLength={500} aria-invalid={ie?.description ? true : undefined} {...form.register(`items.${i}.description`)} />
                      {ie?.description && <p className="mt-1 text-xs text-danger">{ie.description.message}</p>}
                    </div>
                    <div>
                      <Input aria-label={`Item ${i + 1} quantity`} inputMode="decimal" aria-invalid={ie?.quantity ? true : undefined} {...form.register(`items.${i}.quantity`)} />
                      {ie?.quantity && <p className="mt-1 text-xs text-danger">{ie.quantity.message}</p>}
                    </div>
                    <div>
                      <Input aria-label={`Item ${i + 1} unit price`} inputMode="decimal" placeholder="0.00" aria-invalid={ie?.unitPrice ? true : undefined} {...form.register(`items.${i}.unitPrice`)} />
                      {ie?.unitPrice && <p className="mt-1 text-xs text-danger">{ie.unitPrice.message}</p>}
                    </div>
                    <div className="max-sm:col-start-1">
                      <Input aria-label={`Item ${i + 1} tax rate`} inputMode="decimal" aria-invalid={ie?.taxRate ? true : undefined} {...form.register(`items.${i}.taxRate`)} />
                      {ie?.taxRate && <p className="mt-1 text-xs text-danger">{ie.taxRate.message}</p>}
                    </div>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove item ${i + 1}`} disabled={fields.length === 1} onClick={() => remove(i)}><X /></Button>
                  </li>
                );
              })}
            </ul>
            {e.items?.message && <p className="mt-1 text-xs text-danger">{e.items.message}</p>}
            <Button type="button" variant="outline" size="sm" className="mt-2" disabled={fields.length >= 100}
              onClick={() => append(blankItem(options.profiles[clientId]?.default_tax_rate ?? items[items.length - 1]?.taxRate ?? "0"))}>
              <Plus /> Add line
            </Button>
          </fieldset>

          <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1 text-[13px]">
            <dt className="text-muted">Subtotal</dt><dd className="tabular text-right">{formatMoney(totals.subtotal, currency)}</dd>
            <dt className="text-muted">Tax</dt><dd className="tabular text-right">{formatMoney(totals.tax, currency)}</dd>
            <dt className="text-muted">Discount</dt><dd className="tabular text-right">−{formatMoney(totals.discount, currency)}</dd>
            <dt className="border-t border-border pt-1 font-medium">Total</dt><dd className="tabular border-t border-border pt-1 text-right font-semibold">{formatMoney(totals.total, currency)}</dd>
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="iv-notes" label="Notes" error={e.notes?.message}><Textarea rows={2} maxLength={2000} {...form.register("notes")} /></FormField>
            <FormField id="iv-terms" label="Payment terms" error={e.terms?.message}><Textarea rows={2} maxLength={2000} placeholder="e.g. Bank transfer within 14 days" {...form.register("terms")} /></FormField>
          </div>
          <ServerError message={serverError} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> {invoice ? "Save draft" : "Create draft"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function NewInvoiceButton({ options, defaults, variant = "primary", label = "New invoice" }: { options: InvoiceFormOptions; defaults?: { clientId?: string; projectId?: string }; variant?: "primary" | "secondary"; label?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><FilePlus2 /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (options.clients.length === 0 ? (
          <DialogContent>
            <DialogHeader><DialogTitle>New invoice</DialogTitle></DialogHeader>
            <DialogBody><p className="text-sm text-muted">Invoices are issued to a client. Add a client first.</p></DialogBody>
            <DialogFooter><Button variant="secondary" onClick={() => setOpen(false)}>Close</Button></DialogFooter>
          </DialogContent>
        ) : <InvoiceForm options={options} defaults={defaults} onDone={() => setOpen(false)} />)}
      </Dialog>
    </>
  );
}

function PaymentForm({ invoice, today, onDone }: { invoice: InvoiceDetail; today: string; onDone: () => void }) {
  const form = useForm<PaymentInput>({
    resolver: zodResolver(paymentSchema) as never,
    defaultValues: { amount: invoice.balance_due, paidAt: today, method: "bank_transfer", reference: "", notes: "" },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => recordPayment(invoice.id, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Outstanding on {invoice.invoice_number}: {formatMoney(invoice.balance_due, invoice.currency)}. Partial payments are allowed; overpayments are not.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="pm-amount" label={`Amount (${invoice.currency})`} error={e.amount?.message} required>
            <Input inputMode="decimal" autoFocus {...form.register("amount")} />
          </FormField>
          <FormField id="pm-date" label="Payment date" error={e.paidAt?.message} required>
            <Input type="date" {...form.register("paidAt")} />
          </FormField>
          <FormField id="pm-method" label="Method" error={e.method?.message}>
            <NativeSelect {...form.register("method")}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pm-ref" label="Reference" error={e.reference?.message}><Input maxLength={120} {...form.register("reference")} /></FormField>
          <FormField id="pm-notes" label="Notes" error={e.notes?.message} className="sm:col-span-2"><Textarea rows={2} maxLength={500} {...form.register("notes")} /></FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Wallet /> Record payment</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ReasonForm({ title, description, confirm, action, onDone }: {
  title: string; description: string; confirm: string; action: (v: ReasonInput) => ReturnType<typeof cancelInvoice>; onDone: () => void;
}) {
  const form = useForm<ReasonInput>({ resolver: zodResolver(reasonSchema) as never, defaultValues: { reason: "" } });
  const { submit, serverError } = useActionSubmit(form, action, () => onDone());
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <DialogBody>
          <FormField id="rs-reason" label="Reason" error={form.formState.errors.reason?.message} required>
            <Textarea rows={2} maxLength={500} autoFocus {...form.register("reason")} />
          </FormField>
          <ServerError message={serverError} className="mt-3" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Back</Button>
          <Button type="submit" variant="danger" loading={form.formState.isSubmitting}><Ban /> {confirm}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Header actions on the invoice page, by status and permission. */
export function InvoiceActions({ invoice, options, canWrite, today }: { invoice: InvoiceDetail; options: InvoiceFormOptions; canWrite: boolean; today: string }) {
  const router = useRouter();
  const [dialog, setDialog] = React.useState<"edit" | "pay" | "cancel" | null>(null);
  const close = () => setDialog(null);
  const isDraft = invoice.status === "draft";
  const open = ["sent", "partially_paid", "overdue"].includes(invoice.status);
  return (
    <>
      <Button size="sm" variant="secondary" asChild>
        <a href={`/finance/invoices/${invoice.id}/pdf`} download><Download /> PDF</a>
      </Button>
      {canWrite && isDraft && (
        <>
          <ConfirmDialog
            trigger={<Button size="sm" variant="ghost"><Trash2 /> Delete draft</Button>}
            title="Delete this draft?" description={`${invoice.invoice_number} has never been issued and will be removed. Its number is not reused.`}
            confirmLabel="Delete draft"
            onConfirm={async () => {
              const res = await callAction(() => deleteDraftInvoice(invoice.id));
              if (!res.ok) throw new ActionError(res.error);
              toast.success(res.message ?? "Deleted");
              router.push("/finance/invoices");
            }}
          />
          <Button size="sm" variant="secondary" onClick={() => setDialog("edit")}><Pencil /> Edit draft</Button>
          <ConfirmDialog
            trigger={<Button size="sm"><Send /> Issue invoice</Button>}
            title={`Issue ${invoice.invoice_number}?`}
            description={`Total ${formatMoney(invoice.total, invoice.currency)}, due ${formatDate(invoice.due_date)}. Once issued, the invoice is locked: lines, amounts and dates can no longer change.`}
            confirmLabel="Issue invoice" tone="primary"
            onConfirm={async () => {
              const res = await callAction(() => issueInvoice(invoice.id));
              if (!res.ok) throw new ActionError(res.error);
              toast.success(res.message ?? "Issued");
              router.refresh();
            }}
          />
        </>
      )}
      {canWrite && open && (
        <>
          <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}><Ban /> Cancel invoice</Button>
          <Button size="sm" onClick={() => setDialog("pay")}><Wallet /> Record payment</Button>
        </>
      )}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && close()}>
        {dialog === "edit" && <InvoiceForm options={options} invoice={invoice} onDone={close} />}
        {dialog === "pay" && <PaymentForm invoice={invoice} today={today} onDone={close} />}
        {dialog === "cancel" && (
          <ReasonForm title={`Cancel ${invoice.invoice_number}?`}
            description={toDecimalPaid(invoice) ? "Void the recorded payments first: an invoice with payments cannot be cancelled." : "The invoice stays on record as cancelled and stops counting as outstanding."}
            confirm="Cancel invoice" action={(v) => cancelInvoice(invoice.id, v)} onDone={close} />
        )}
      </Dialog>
    </>
  );
}

function toDecimalPaid(invoice: InvoiceDetail) {
  return invoice.amount_paid !== "0.00" && invoice.amount_paid !== "0";
}

export function VoidPaymentButton({ paymentId, label }: { paymentId: string; label: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Void payment ${label}`}><Ban /> Void</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <ReasonForm title="Void this payment?" description={`${label}. The payment stays on record as voided and the invoice balance goes back up.`}
            confirm="Void payment" action={(v) => voidPayment(paymentId, v)} onDone={() => setOpen(false)} />
        )}
      </Dialog>
    </>
  );
}
