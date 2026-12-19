"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { FileUp, Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { createClient } from "@/lib/supabase/client";
import { MAX_RECEIPT_BYTES, RECEIPTS_BUCKET, RECEIPT_TYPES, formatBytes, safeFileName } from "@/lib/storage";
import type { ActionResult } from "@/lib/actions";
import {
  AD_PLATFORMS, ATTRIBUTION_LABEL, ATTRIBUTION_STATUSES, CATEGORY_LABEL, EXPENSE_CATEGORIES, EXPENSE_PAYMENT_STATUSES,
  PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PLATFORM_LABEL, REVENUE_SOURCES, REVENUE_SOURCE_LABEL, VERIFICATION_LABEL,
  VERIFICATION_STATUSES, expenseSchema, revenueSchema, type ExpenseInput, type RevenueInput,
} from "./schema";
import { recordExpense, recordRevenue } from "./actions";
import { humanize } from "@/lib/utils";

export type EntryFormOptions = {
  organizationId: string;
  clients: { id: string; name: string }[];
  campaigns: { id: string; name: string; client_id: string; currency: string }[];
  currencies: string[];
  baseCurrency: string;
  today: string;
};

type Defaults = { clientId?: string; campaignId?: string };

function campaignsFor(options: EntryFormOptions, clientId: string | undefined) {
  return clientId ? options.campaigns.filter((c) => c.client_id === clientId) : [];
}

// --- Revenue ----------------------------------------------------------------------

function RevenueForm({ options, defaults, onDone }: { options: EntryFormOptions; defaults?: Defaults; onDone: () => void }) {
  const form = useForm<RevenueInput>({
    resolver: zodResolver(revenueSchema) as never,
    defaultValues: {
      clientId: defaults?.clientId ?? "", campaignId: defaults?.campaignId ?? "", revenueDate: options.today, amount: "", refundAmount: "",
      currency: options.campaigns.find((c) => c.id === defaults?.campaignId)?.currency ?? options.baseCurrency,
      source: "client_reported", attributionStatus: defaults?.campaignId ? "attributed" : "unattributed", adPlatform: "",
      orderReference: "", ordersCount: "", newCustomers: "", verificationStatus: "unverified", description: "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, recordRevenue, () => onDone());
  const e = form.formState.errors;
  const clientId = useWatch({ control: form.control, name: "clientId" });
  const campaignId = useWatch({ control: form.control, name: "campaignId" });
  const list = campaignsFor(options, clientId);

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Record revenue</DialogTitle>
          <DialogDescription>
            The client&apos;s business revenue (sales, orders) — not MUSE&apos;s fees, which are billed through invoices.
            Amounts cannot be edited later; corrections and refunds are added as adjustments.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="rv-client" label="Client" error={e.clientId?.message} required>
            <NativeSelect {...form.register("clientId", {
              onChange: () => { form.setValue("campaignId", ""); form.setValue("attributionStatus", "unattributed"); },
            })}>
              <option value="">Select a client…</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-campaign" label="Campaign" error={e.campaignId?.message} hint={clientId && list.length === 0 ? "This client has no campaigns." : undefined}>
            <NativeSelect disabled={!clientId} {...form.register("campaignId", {
              onChange: (ev) => { if (ev.target.value && form.getValues("attributionStatus") === "unattributed") form.setValue("attributionStatus", "attributed"); },
            })}>
              <option value="">Not linked to a campaign</option>
              {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-date" label="Date" error={e.revenueDate?.message} required>
            <Input type="date" max="2100-12-31" {...form.register("revenueDate")} />
          </FormField>
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <FormField id="rv-amount" label="Gross amount" error={e.amount?.message} required>
              <Input inputMode="decimal" placeholder="0.00" {...form.register("amount")} />
            </FormField>
            <FormField id="rv-currency" label="Currency" error={e.currency?.message}>
              <NativeSelect {...form.register("currency")}>
                {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </FormField>
          </div>
          <FormField id="rv-refund" label="Refunds" error={e.refundAmount?.message} hint="Already refunded at the time of entry">
            <Input inputMode="decimal" placeholder="0.00" {...form.register("refundAmount")} />
          </FormField>
          <FormField id="rv-source" label="Source" error={e.source?.message}>
            <NativeSelect {...form.register("source")}>
              {REVENUE_SOURCES.map((s) => <option key={s} value={s}>{REVENUE_SOURCE_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-attr" label="Attribution" error={e.attributionStatus?.message}
            hint="Only “Attributed” revenue counts toward ROAS">
            <NativeSelect {...form.register("attributionStatus")}>
              {ATTRIBUTION_STATUSES.map((s) => <option key={s} value={s} disabled={s !== "unattributed" && !campaignId}>{ATTRIBUTION_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-platform" label="Attributed platform" error={e.adPlatform?.message}>
            <NativeSelect {...form.register("adPlatform")}>
              <option value="">None / not platform-specific</option>
              {AD_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-verify" label="Verification" error={e.verificationStatus?.message}>
            <NativeSelect {...form.register("verificationStatus")}>
              {VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{VERIFICATION_LABEL[s]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rv-order" label="Order reference" error={e.orderReference?.message} hint="Prevents the same order being counted twice">
            <Input maxLength={120} {...form.register("orderReference")} />
          </FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField id="rv-orders" label="Orders" error={e.ordersCount?.message}>
              <Input inputMode="numeric" {...form.register("ordersCount")} />
            </FormField>
            <FormField id="rv-newcust" label="New customers" error={e.newCustomers?.message}>
              <Input inputMode="numeric" {...form.register("newCustomers")} />
            </FormField>
          </div>
          <FormField id="rv-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={2} maxLength={500} {...form.register("description")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Record revenue</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function RecordRevenueButton({ options, defaults, variant = "primary", label = "Record revenue" }: {
  options: EntryFormOptions; defaults?: Defaults; variant?: "primary" | "secondary"; label?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (options.clients.length === 0 ? <NoClients onDone={() => setOpen(false)} /> : <RevenueForm options={options} defaults={defaults} onDone={() => setOpen(false)} />)}
      </Dialog>
    </>
  );
}

function NoClients({ onDone }: { onDone: () => void }) {
  return (
    <DialogContent>
      <DialogHeader><DialogTitle>Record revenue</DialogTitle></DialogHeader>
      <DialogBody><p className="text-sm text-muted">Revenue belongs to a client. Add a client first from the Clients page.</p></DialogBody>
      <DialogFooter><Button variant="secondary" onClick={onDone}>Close</Button></DialogFooter>
    </DialogContent>
  );
}

// --- Receipts ----------------------------------------------------------------------

/** Uploads a receipt as the signed-in user (Storage RLS: finance.write). */
export async function uploadReceipt(organizationId: string, file: File): Promise<{ path: string } | { error: string }> {
  if (file.size === 0) return { error: "The file is empty." };
  if (file.size > MAX_RECEIPT_BYTES) return { error: `Receipts can be up to ${formatBytes(MAX_RECEIPT_BYTES)}.` };
  if (!RECEIPT_TYPES.includes(file.type)) return { error: "Receipts must be PDF, PNG, JPEG or WebP files." };
  const path = `${organizationId}/expenses/${crypto.randomUUID()}/${safeFileName(file.name)}`;
  const { error } = await createClient().storage.from(RECEIPTS_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { error: /row-level security|unauthorized|403/i.test(error.message) ? "You do not have permission to upload receipts." : `Upload failed: ${error.message}` };
  return { path };
}

export function ReceiptPicker({ file, onChange, id }: { file: File | null; onChange: (f: File | null) => void; id: string }) {
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-2">
      <input ref={ref} id={id} type="file" className="sr-only" accept={RECEIPT_TYPES.join(",")}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          if (f && f.size > MAX_RECEIPT_BYTES) { toast.error(`“${f.name}” is larger than ${formatBytes(MAX_RECEIPT_BYTES)}.`); e.target.value = ""; return; }
          if (f && !RECEIPT_TYPES.includes(f.type)) { toast.error("Receipts must be PDF, PNG, JPEG or WebP files."); e.target.value = ""; return; }
          onChange(f);
        }} />
      <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()}><FileUp /> {file ? "Change file" : "Attach receipt"}</Button>
      {file ? (
        <span className="min-w-0 truncate text-xs text-muted">
          {file.name} · {formatBytes(file.size)}{" "}
          <button type="button" className="text-subtle underline hover:text-foreground" onClick={() => { onChange(null); if (ref.current) ref.current.value = ""; }}>remove</button>
        </span>
      ) : <span className="text-xs text-subtle">PDF or image, up to {formatBytes(MAX_RECEIPT_BYTES)}</span>}
    </div>
  );
}

// --- Expenses ----------------------------------------------------------------------

function ExpenseForm({ options, defaults, onDone }: { options: EntryFormOptions; defaults?: Defaults & { internal?: boolean }; onDone: () => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const form = useForm<ExpenseInput>({
    resolver: zodResolver(expenseSchema) as never,
    defaultValues: {
      clientId: defaults?.clientId ?? "", campaignId: defaults?.campaignId ?? "", category: "advertising", expenseDate: options.today,
      amount: "", currency: options.campaigns.find((c) => c.id === defaults?.campaignId)?.currency ?? options.baseCurrency,
      description: "", vendor: "", paidBy: defaults?.internal ? "agency" : "client", paymentStatus: "unpaid", paymentMethod: "", adPlatform: "",
    },
  });
  const action = async (v: ExpenseInput): Promise<ActionResult<{ id: string }>> => {
    let receipt: { receiptPath?: string; receiptName?: string } = {};
    if (file) {
      const up = await uploadReceipt(options.organizationId, file);
      if ("error" in up) return { ok: false, error: up.error };
      receipt = { receiptPath: up.path, receiptName: file.name.slice(0, 255) };
    }
    return recordExpense({ ...v, ...receipt });
  };
  const { submit, serverError } = useActionSubmit(form, action, () => onDone());
  const e = form.formState.errors;
  const clientId = useWatch({ control: form.control, name: "clientId" });
  const category = useWatch({ control: form.control, name: "category" });
  const list = campaignsFor(options, clientId);

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Record expense</DialogTitle>
          <DialogDescription>
            Campaign costs count toward the client&apos;s total investment. Leave the client empty for MUSE&apos;s own
            (internal) expenses. Amounts cannot be edited later; corrections are added as adjustments.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="ex-client" label="Client" error={e.clientId?.message}>
            <NativeSelect {...form.register("clientId", {
              onChange: (ev) => { form.setValue("campaignId", ""); if (!ev.target.value) form.setValue("paidBy", "agency"); },
            })}>
              <option value="">MUSE internal (no client)</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ex-campaign" label="Campaign" error={e.campaignId?.message}>
            <NativeSelect disabled={!clientId} {...form.register("campaignId")}>
              <option value="">Not linked to a campaign</option>
              {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ex-category" label="Category" error={e.category?.message} required>
            <NativeSelect {...form.register("category", { onChange: (ev) => { if (ev.target.value !== "advertising") form.setValue("adPlatform", ""); } })}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </NativeSelect>
          </FormField>
          {category === "advertising" ? (
            <FormField id="ex-platform" label="Advertising platform" error={e.adPlatform?.message}>
              <NativeSelect {...form.register("adPlatform")}>
                <option value="">Not specified</option>
                {AD_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
              </NativeSelect>
            </FormField>
          ) : <div className="hidden sm:block" />}
          <FormField id="ex-date" label="Date" error={e.expenseDate?.message} required>
            <Input type="date" max="2100-12-31" {...form.register("expenseDate")} />
          </FormField>
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <FormField id="ex-amount" label="Amount" error={e.amount?.message} required>
              <Input inputMode="decimal" placeholder="0.00" {...form.register("amount")} />
            </FormField>
            <FormField id="ex-currency" label="Currency" error={e.currency?.message}>
              <NativeSelect {...form.register("currency")}>
                {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </FormField>
          </div>
          <FormField id="ex-desc" label="Description" error={e.description?.message} required className="sm:col-span-2">
            <Input maxLength={500} {...form.register("description")} />
          </FormField>
          <FormField id="ex-vendor" label="Vendor / payee" error={e.vendor?.message}>
            <Input maxLength={160} {...form.register("vendor")} />
          </FormField>
          <FormField id="ex-paidby" label="Cost borne by" error={e.paidBy?.message} hint="MUSE-borne costs reduce MUSE's own profit">
            <NativeSelect {...form.register("paidBy")}>
              <option value="client" disabled={!clientId}>Client</option>
              <option value="agency">MUSE (agency)</option>
            </NativeSelect>
          </FormField>
          <FormField id="ex-status" label="Payment status" error={e.paymentStatus?.message}>
            <NativeSelect {...form.register("paymentStatus")}>
              {EXPENSE_PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ex-method" label="Payment method" error={e.paymentMethod?.message}>
            <NativeSelect {...form.register("paymentMethod")}>
              <option value="">Not specified</option>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </NativeSelect>
          </FormField>
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-[13px] font-medium text-foreground/90">Receipt</p>
            <ReceiptPicker id="ex-receipt" file={file} onChange={setFile} />
          </div>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Record expense</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function RecordExpenseButton({ options, defaults, variant = "primary", label = "Record expense" }: {
  options: EntryFormOptions; defaults?: Defaults & { internal?: boolean }; variant?: "primary" | "secondary"; label?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <ExpenseForm options={options} defaults={defaults} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}
