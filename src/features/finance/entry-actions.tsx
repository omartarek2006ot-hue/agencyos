"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Ban, Download, FileUp, History, MoreHorizontal, Pencil, Plus, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { callAction } from "@/lib/call-action";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate, formatInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import {
  AD_PLATFORMS, ATTRIBUTION_LABEL, ATTRIBUTION_STATUSES, EXPENSE_PAYMENT_STATUSES, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PLATFORM_LABEL,
  REVENUE_SOURCES, REVENUE_SOURCE_LABEL, VERIFICATION_LABEL, VERIFICATION_STATUSES,
  adjustmentSchema, expenseUpdateSchema, revenueClassifySchema, voidSchema,
  type AdjustmentInput, type ExpenseUpdateInput, type RevenueClassifyInput, type VoidInput,
} from "./schema";
import { addAdjustment, attachReceipt, classifyRevenue, getReceiptUrl, loadEntryHistory, updateExpense, voidEntry } from "./actions";
import { ReceiptPicker, uploadReceipt } from "./entry-forms";
import type { EntryHistory, ExpenseRow, RevenueRow } from "./queries";

type Dialogs = "edit" | "refund" | "correction" | "void" | "history" | "receipt" | null;

function VoidDialog({ kind, id, label, onDone }: { kind: "revenue" | "expense"; id: string; label: string; onDone: () => void }) {
  const form = useForm<VoidInput>({ resolver: zodResolver(voidSchema) as never, defaultValues: { reason: "" } });
  const { submit, serverError } = useActionSubmit(form, (v) => voidEntry(kind, id, v), () => onDone());
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Void {kind}</DialogTitle>
          <DialogDescription>
            “{label}” will stop counting in every total. It is not deleted: it stays in the ledger and the audit trail with your reason.
            This cannot be undone — record a new entry if needed.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <FormField id="void-reason" label="Reason" error={form.formState.errors.reason?.message} required>
            <Textarea rows={2} maxLength={500} autoFocus {...form.register("reason")} />
          </FormField>
          <ServerError message={serverError} className="mt-3" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="danger" loading={form.formState.isSubmitting}><Ban /> Void entry</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function AdjustmentDialog({ kind, id, mode, currency, today, current, onDone }: {
  kind: "revenue" | "expense"; id: string; mode: "refund" | "correction"; currency: string; today: string; current: string; onDone: () => void;
}) {
  const form = useForm<AdjustmentInput>({ resolver: zodResolver(adjustmentSchema) as never, defaultValues: { kind: mode, amount: "", date: today, reason: "" } });
  const { submit, serverError } = useActionSubmit(form, (v) => addAdjustment(kind, id, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{mode === "refund" ? "Record a refund" : "Add a correction"}</DialogTitle>
          <DialogDescription>
            {mode === "refund"
              ? `The refunded amount, in ${currency}. It is subtracted from net revenue.`
              : `A signed amount in ${currency} added to the original (use a minus sign to reduce it). The original amount is kept.`}
            {" "}Current {kind === "revenue" ? "gross" : "amount"}: {formatMoney(current, currency)}.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="adj-amount" label={mode === "refund" ? "Refund amount" : "Correction"} error={e.amount?.message} required>
            <Input inputMode="decimal" autoFocus placeholder={mode === "refund" ? "0.00" : "-0.00"} {...form.register("amount")} />
          </FormField>
          <FormField id="adj-date" label="Date" error={e.date?.message} required>
            <Input type="date" {...form.register("date")} />
          </FormField>
          <FormField id="adj-reason" label="Reason" error={e.reason?.message} required className="sm:col-span-2">
            <Textarea rows={2} maxLength={500} {...form.register("reason")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Plus /> {mode === "refund" ? "Record refund" : "Add correction"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function HistoryDialog({ kind, id, currency, timeZone, onDone }: { kind: "revenue" | "expense"; id: string; currency: string; timeZone: string; onDone: () => void }) {
  const [data, setData] = React.useState<EntryHistory | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    void callAction(() => loadEntryHistory(kind, id)).then((res) => {
      if (!live) return;
      if (res.ok) setData(res.data); else setError(res.error);
    });
    return () => { live = false; };
  }, [kind, id]);
  return (
    <DialogContent className="max-w-xl">
      <DialogHeader>
        <DialogTitle>History</DialogTitle>
        <DialogDescription>Adjustments and every recorded change to this entry.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {error ? <ServerError message={error} /> : !data ? <p className="text-sm text-muted">Loading…</p> : (
          <>
            <section>
              <h3 className="mb-1.5 text-xs font-medium tracking-wide text-muted uppercase">Adjustments</h3>
              {data.adjustments.length === 0 ? <p className="text-[13px] text-subtle">No adjustments.</p> : (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {data.adjustments.map((a) => (
                    <li key={a.id} className="flex items-start justify-between gap-3 px-3 py-2 text-[13px]">
                      <div className="min-w-0">
                        <p className="font-medium">{a.kind === "refund" ? "Refund" : "Correction"} · {formatDate(a.adjustment_date)}</p>
                        <p className="text-xs text-muted">{a.reason}{a.author ? ` — ${a.author}` : ""}</p>
                      </div>
                      <span className="tabular shrink-0">{a.kind === "refund" ? "−" : ""}{formatMoney(a.amount_delta, currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section>
              <h3 className="mb-1.5 text-xs font-medium tracking-wide text-muted uppercase">Audit trail</h3>
              {data.audit.length === 0 ? <p className="text-[13px] text-subtle">Viewing the audit trail needs the audit permission.</p> : (
                <ul className="flex flex-col gap-1 text-[13px]">
                  {data.audit.map((a) => (
                    <li key={a.id} className="flex justify-between gap-3">
                      <span>
                        {a.action === "INSERT" ? "Recorded" : `Changed ${(a.changed_fields ?? []).filter((f) => !f.endsWith("_base")).map(humanize).join(", ")}`}
                        {a.actor ? <span className="text-muted"> by {a.actor}</span> : null}
                      </span>
                      <span className="tabular shrink-0 text-xs text-subtle">{formatInTz(a.created_at, timeZone, "datetime")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </DialogBody>
      <DialogFooter><Button variant="secondary" onClick={onDone}>Close</Button></DialogFooter>
    </DialogContent>
  );
}

function ClassifyDialog({ row, onDone }: { row: RevenueRow; onDone: () => void }) {
  const form = useForm<RevenueClassifyInput>({
    resolver: zodResolver(revenueClassifySchema) as never,
    defaultValues: {
      source: row.source as RevenueClassifyInput["source"], attributionStatus: row.attribution_status as RevenueClassifyInput["attributionStatus"],
      adPlatform: row.ad_platform ?? "", orderReference: row.order_reference ?? "", ordersCount: row.orders_count?.toString() ?? "",
      newCustomers: row.new_customers?.toString() ?? "", verificationStatus: row.verification_status as RevenueClassifyInput["verificationStatus"],
      description: row.description ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => classifyRevenue(row.id, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Edit revenue details</DialogTitle>
          <DialogDescription>Classification only. The amount, date, currency and links are locked; use a correction or void instead.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="rc-verify" label="Verification" error={e.verificationStatus?.message}>
            <NativeSelect {...form.register("verificationStatus")}>
              {VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{VERIFICATION_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rc-attr" label="Attribution" error={e.attributionStatus?.message}>
            <NativeSelect {...form.register("attributionStatus")}>
              {ATTRIBUTION_STATUSES.map((s) => <option key={s} value={s} disabled={s !== "unattributed" && !row.campaign}>{ATTRIBUTION_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rc-source" label="Source" error={e.source?.message}>
            <NativeSelect {...form.register("source")}>
              {REVENUE_SOURCES.map((s) => <option key={s} value={s}>{REVENUE_SOURCE_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rc-platform" label="Attributed platform" error={e.adPlatform?.message}>
            <NativeSelect {...form.register("adPlatform")}>
              <option value="">None / not platform-specific</option>
              {AD_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rc-order" label="Order reference" error={e.orderReference?.message}>
            <Input maxLength={120} {...form.register("orderReference")} />
          </FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField id="rc-orders" label="Orders" error={e.ordersCount?.message}><Input inputMode="numeric" {...form.register("ordersCount")} /></FormField>
            <FormField id="rc-new" label="New customers" error={e.newCustomers?.message}><Input inputMode="numeric" {...form.register("newCustomers")} /></FormField>
          </div>
          <FormField id="rc-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={2} maxLength={500} {...form.register("description")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ExpenseEditDialog({ row, onDone }: { row: ExpenseRow; onDone: () => void }) {
  const form = useForm<ExpenseUpdateInput>({
    resolver: zodResolver(expenseUpdateSchema) as never,
    defaultValues: {
      description: row.description, vendor: row.vendor ?? "", paidBy: row.paid_by,
      paymentStatus: row.payment_status as ExpenseUpdateInput["paymentStatus"], paymentMethod: row.payment_method ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => updateExpense(row.id, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Edit expense details</DialogTitle>
          <DialogDescription>The amount, date, currency, category and links are locked; use a correction or void instead.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="ee-desc" label="Description" error={e.description?.message} required className="sm:col-span-2">
            <Input maxLength={500} {...form.register("description")} />
          </FormField>
          <FormField id="ee-vendor" label="Vendor / payee" error={e.vendor?.message}><Input maxLength={160} {...form.register("vendor")} /></FormField>
          <FormField id="ee-paidby" label="Cost borne by" error={e.paidBy?.message}>
            <NativeSelect {...form.register("paidBy")}>
              <option value="client" disabled={!row.client}>Client</option>
              <option value="agency">MUSE (agency)</option>
            </NativeSelect>
          </FormField>
          <FormField id="ee-status" label="Payment status" error={e.paymentStatus?.message}>
            <NativeSelect {...form.register("paymentStatus")}>
              {EXPENSE_PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ee-method" label="Payment method" error={e.paymentMethod?.message}>
            <NativeSelect {...form.register("paymentMethod")}>
              <option value="">Not specified</option>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </NativeSelect>
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ReceiptDialog({ row, organizationId, onDone }: { row: ExpenseRow; organizationId: string; onDone: () => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const { run, busy } = useRunAction();
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{row.receipt_name ? "Replace receipt" : "Attach receipt"}</DialogTitle>
        <DialogDescription>{row.receipt_name ? "The previous file is kept in storage for the audit trail." : `For “${row.description}”.`}</DialogDescription>
      </DialogHeader>
      <DialogBody><ReceiptPicker id="rc-file" file={file} onChange={setFile} /></DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
        <Button disabled={!file} loading={busy !== null} onClick={async () => {
          if (!file) return;
          const up = await uploadReceipt(organizationId, file);
          if ("error" in up) { toast.error(up.error); return; }
          const res = await run("receipt", () => attachReceipt(row.id, up.path, file.name.slice(0, 255)));
          if (res.ok) onDone();
        }}><FileUp /> Upload</Button>
      </DialogFooter>
    </DialogContent>
  );
}

async function downloadReceipt(id: string) {
  const res = await callAction(() => getReceiptUrl(id));
  if (!res.ok) { toast.error(res.error); return; }
  window.location.assign(res.data.url);
}

export function RevenueRowActions({ row, canWrite, today, timeZone }: { row: RevenueRow; canWrite: boolean; today: string; timeZone: string }) {
  const [dialog, setDialog] = React.useState<Dialogs>(null);
  const close = () => setDialog(null);
  const live = !row.voided_at;
  const label = row.order_reference ?? row.description ?? `${formatMoney(row.amount, row.currency)} on ${formatDate(row.revenue_date)}`;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for revenue ${label}`}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("edit")}><Pencil /> Edit details</DropdownMenuItem>}
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("refund")}><RotateCcw /> Record refund</DropdownMenuItem>}
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("correction")}><Plus /> Add correction</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setDialog("history")}><History /> History</DropdownMenuItem>
          {canWrite && live && <DropdownMenuItem className="text-danger" onSelect={() => setDialog("void")}><Ban /> Void</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && close()}>
        {dialog === "edit" && <ClassifyDialog row={row} onDone={close} />}
        {(dialog === "refund" || dialog === "correction") && (
          <AdjustmentDialog kind="revenue" id={row.id} mode={dialog} currency={row.currency} today={today} current={toDecimal(row.amount).plus(toDecimal(row.adjustment_total)).toFixed(2)} onDone={close} />
        )}
        {dialog === "history" && <HistoryDialog kind="revenue" id={row.id} currency={row.currency} timeZone={timeZone} onDone={close} />}
        {dialog === "void" && <VoidDialog kind="revenue" id={row.id} label={label} onDone={close} />}
      </Dialog>
    </>
  );
}

export function ExpenseRowActions({ row, canWrite, today, timeZone, organizationId }: {
  row: ExpenseRow; canWrite: boolean; today: string; timeZone: string; organizationId: string;
}) {
  const [dialog, setDialog] = React.useState<Dialogs>(null);
  const close = () => setDialog(null);
  const live = !row.voided_at;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for expense ${row.description}`}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("edit")}><Pencil /> Edit details</DropdownMenuItem>}
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("correction")}><Plus /> Add correction</DropdownMenuItem>}
          {row.receipt_name && <DropdownMenuItem onSelect={() => void downloadReceipt(row.id)}><Download /> Download receipt</DropdownMenuItem>}
          {canWrite && live && <DropdownMenuItem onSelect={() => setDialog("receipt")}><FileUp /> {row.receipt_name ? "Replace receipt" : "Attach receipt"}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setDialog("history")}><History /> History</DropdownMenuItem>
          {canWrite && live && <DropdownMenuItem className="text-danger" onSelect={() => setDialog("void")}><Ban /> Void</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && close()}>
        {dialog === "edit" && <ExpenseEditDialog row={row} onDone={close} />}
        {dialog === "correction" && <AdjustmentDialog kind="expense" id={row.id} mode="correction" currency={row.currency} today={today} current={row.net_amount} onDone={close} />}
        {dialog === "receipt" && <ReceiptDialog row={row} organizationId={organizationId} onDone={close} />}
        {dialog === "history" && <HistoryDialog kind="expense" id={row.id} currency={row.currency} timeZone={timeZone} onDone={close} />}
        {dialog === "void" && <VoidDialog kind="expense" id={row.id} label={row.description} onDone={close} />}
      </Dialog>
    </>
  );
}
