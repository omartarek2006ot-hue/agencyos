"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { PencilLine, Plus, Save, Target, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { formatDate } from "@/lib/tz";
import {
  AD_PLATFORMS, PLATFORM_LABEL, budgetSchema, performanceSchema, profileSchema,
  type BudgetInput, type PerformanceInput, type ProfileInput,
} from "./schema";
import { deletePerformance, saveBudget, saveFinancialProfile, savePerformance } from "./actions";
import type { BudgetRow, FinancialProfile, PerformanceRow } from "./queries";

const BUDGET_LINES: { key: keyof BudgetInput; label: string }[] = [
  { key: "expectedRevenue", label: "Expected revenue" },
  { key: "expectedAdSpend", label: "Expected ad spend" },
  { key: "expectedProduction", label: "Expected production" },
  { key: "expectedInfluencer", label: "Expected influencer costs" },
  { key: "expectedAgencyFees", label: "Expected agency fees" },
  { key: "expectedOther", label: "Expected other costs" },
];

// --- Campaign budget ------------------------------------------------------------------

function BudgetForm({ campaignId, budget, currencies, defaultCurrency, onDone }: {
  campaignId: string; budget: BudgetRow | null; currencies: string[]; defaultCurrency: string; onDone: () => void;
}) {
  const form = useForm<BudgetInput>({
    resolver: zodResolver(budgetSchema) as never,
    defaultValues: {
      currency: budget?.currency ?? defaultCurrency,
      approvedBudget: budget?.approved_budget ?? "",
      expectedRevenue: budget?.expected_revenue ?? "",
      expectedAdSpend: budget?.expected_ad_spend ?? "",
      expectedProduction: budget?.expected_production ?? "",
      expectedInfluencer: budget?.expected_influencer ?? "",
      expectedAgencyFees: budget?.expected_agency_fees ?? "",
      expectedOther: budget?.expected_other ?? "",
      notes: budget?.notes ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveBudget(campaignId, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent className="sm:max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{budget ? "Edit campaign plan" : "Set campaign plan"}</DialogTitle>
          <DialogDescription>
            The approved budget and expected figures for the whole campaign. Actuals come from recorded revenue and expenses;
            every change to the plan is kept in the financial audit log.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="bg-cur" label="Plan currency" error={e.currency?.message} required>
            <NativeSelect {...form.register("currency")}>
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="bg-approved" label="Approved budget" error={e.approvedBudget?.message} hint="Total the client approved for costs">
            <Input inputMode="decimal" placeholder="0.00" {...form.register("approvedBudget")} />
          </FormField>
          {BUDGET_LINES.map((l) => (
            <FormField key={l.key} id={`bg-${l.key}`} label={l.label} error={e[l.key]?.message}>
              <Input inputMode="decimal" placeholder="0.00" {...form.register(l.key)} />
            </FormField>
          ))}
          <FormField id="bg-notes" label="Notes" error={e.notes?.message} className="sm:col-span-2">
            <Textarea rows={2} maxLength={2000} {...form.register("notes")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save plan</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function BudgetButton(props: { campaignId: string; budget: BudgetRow | null; currencies: string[]; defaultCurrency: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={props.budget ? "secondary" : "primary"} onClick={() => setOpen(true)}>
        {props.budget ? <PencilLine /> : <Target />} {props.budget ? "Edit plan" : "Set plan"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>{open && <BudgetForm {...props} onDone={() => setOpen(false)} />}</Dialog>
    </>
  );
}

// --- Ad performance (manual entry; platform-reported) -------------------------------------

function PerformanceForm({ campaignId, row, currencies, defaultCurrency, today, onDone }: {
  campaignId: string; row: PerformanceRow | null; currencies: string[]; defaultCurrency: string; today: string; onDone: () => void;
}) {
  const form = useForm<PerformanceInput>({
    resolver: zodResolver(performanceSchema) as never,
    defaultValues: {
      platform: (row?.platform as PerformanceInput["platform"]) ?? "meta",
      date: row?.performance_date ?? today,
      externalCampaignId: row?.external_campaign_id ?? "",
      impressions: row ? String(row.impressions) : "",
      reach: row?.reach != null ? String(row.reach) : "",
      clicks: row ? String(row.clicks) : "",
      conversions: row?.conversions ?? "",
      leads: row ? String(row.leads) : "",
      reportedSpend: row?.reported_spend ?? "",
      reportedConversionValue: row?.reported_conversion_value ?? "",
      reportedRoas: row?.reported_roas ?? "",
      currency: row?.currency ?? defaultCurrency,
      notes: row?.notes ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => savePerformance(campaignId, row?.id ?? null, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent className="sm:max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{row ? "Edit platform figures" : "Add platform figures"}</DialogTitle>
          <DialogDescription>
            Figures as reported by the advertising platform for one day. They are stored as platform-reported and are never
            counted as verified sales or as MUSE&apos;s recorded ad spend.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="pf-platform" label="Platform" error={e.platform?.message} required>
            <NativeSelect {...form.register("platform")}>
              {AD_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pf-date" label="Date" error={e.date?.message} required>
            <Input type="date" {...form.register("date")} />
          </FormField>
          <FormField id="pf-imp" label="Impressions" error={e.impressions?.message} required>
            <Input inputMode="numeric" placeholder="0" {...form.register("impressions")} />
          </FormField>
          <FormField id="pf-reach" label="Reach" error={e.reach?.message}>
            <Input inputMode="numeric" {...form.register("reach")} />
          </FormField>
          <FormField id="pf-clicks" label="Clicks" error={e.clicks?.message} required>
            <Input inputMode="numeric" placeholder="0" {...form.register("clicks")} />
          </FormField>
          <FormField id="pf-conv" label="Conversions" error={e.conversions?.message}>
            <Input inputMode="decimal" placeholder="0" {...form.register("conversions")} />
          </FormField>
          <FormField id="pf-leads" label="Leads" error={e.leads?.message}>
            <Input inputMode="numeric" placeholder="0" {...form.register("leads")} />
          </FormField>
          <FormField id="pf-cur" label="Currency" error={e.currency?.message} required>
            <NativeSelect {...form.register("currency")}>
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pf-spend" label="Reported spend" error={e.reportedSpend?.message}>
            <Input inputMode="decimal" placeholder="0.00" {...form.register("reportedSpend")} />
          </FormField>
          <FormField id="pf-value" label="Reported conversion value" error={e.reportedConversionValue?.message}>
            <Input inputMode="decimal" {...form.register("reportedConversionValue")} />
          </FormField>
          <FormField id="pf-roas" label="Reported ROAS" error={e.reportedRoas?.message} hint="As shown by the platform">
            <Input inputMode="decimal" {...form.register("reportedRoas")} />
          </FormField>
          <FormField id="pf-ext" label="Platform campaign ID" error={e.externalCampaignId?.message}>
            <Input maxLength={120} {...form.register("externalCampaignId")} />
          </FormField>
          <FormField id="pf-notes" label="Notes" error={e.notes?.message} className="sm:col-span-2">
            <Input maxLength={500} {...form.register("notes")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save figures</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

type PerfProps = { campaignId: string; currencies: string[]; defaultCurrency: string; today: string };

export function AddPerformanceButton(props: PerfProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus /> Add figures</Button>
      <Dialog open={open} onOpenChange={setOpen}>{open && <PerformanceForm {...props} row={null} onDone={() => setOpen(false)} />}</Dialog>
    </>
  );
}

export function PerformanceRowActions({ row, ...props }: PerfProps & { row: PerformanceRow }) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const label = `${PLATFORM_LABEL[row.platform as keyof typeof PLATFORM_LABEL] ?? row.platform} on ${formatDate(row.performance_date)}`;
  return (
    <div className="flex justify-end gap-1">
      <Button variant="ghost" size="icon-sm" aria-label={`Edit figures for ${label}`} onClick={() => setOpen(true)} disabled={row.source !== "manual"}
        title={row.source !== "manual" ? "Imported figures cannot be edited by hand" : undefined}>
        <PencilLine />
      </Button>
      <ConfirmDialog
        trigger={<Button variant="ghost" size="icon-sm" aria-label={`Delete figures for ${label}`}><Trash2 /></Button>}
        title="Delete platform figures?"
        description={`${label}. Delivery metrics will be recalculated without this day. The deletion is recorded in the audit log.`}
        confirmLabel="Delete figures"
        onConfirm={async () => {
          const res = await callAction(() => deletePerformance(props.campaignId, row.id));
          if (!res.ok) throw new ActionError(res.error);
          toast.success(res.message ?? "Deleted");
          router.refresh();
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>{open && <PerformanceForm {...props} row={row} onDone={() => setOpen(false)} />}</Dialog>
    </div>
  );
}


// --- Client billing profile ---------------------------------------------------------------

export function ProfileForm({ clientId, profile, currencies, canWrite }: {
  clientId: string; profile: FinancialProfile | null; currencies: string[]; canWrite: boolean;
}) {
  const form = useForm<ProfileInput>({
    resolver: zodResolver(profileSchema) as never,
    defaultValues: {
      billingCurrency: profile?.billing_currency ?? "",
      paymentTermsDays: String(profile?.payment_terms_days ?? 14),
      defaultTaxRate: profile?.default_tax_rate ?? "14",
      taxRegistrationNumber: profile?.tax_registration_number ?? "",
      billingEmail: profile?.billing_email ?? "",
      billingAddress: profile?.billing_address ?? "",
      notes: profile?.notes ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveFinancialProfile(clientId, v), () => form.reset(form.getValues()));
  const e = form.formState.errors;
  return (
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
      <fieldset disabled={!canWrite} className="contents">
        <FormField id="fp-cur" label="Billing currency" error={e.billingCurrency?.message} hint="Default for new invoices">
          <NativeSelect {...form.register("billingCurrency")}>
            <option value="">Organization default</option>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </NativeSelect>
        </FormField>
        <FormField id="fp-terms" label="Payment terms (days)" error={e.paymentTermsDays?.message} required>
          <Input inputMode="numeric" {...form.register("paymentTermsDays")} />
        </FormField>
        <FormField id="fp-tax" label="Default tax rate (%)" error={e.defaultTaxRate?.message} required>
          <Input inputMode="decimal" {...form.register("defaultTaxRate")} />
        </FormField>
        <FormField id="fp-reg" label="Tax registration number" error={e.taxRegistrationNumber?.message}>
          <Input maxLength={60} {...form.register("taxRegistrationNumber")} />
        </FormField>
        <FormField id="fp-email" label="Billing email" error={e.billingEmail?.message} className="sm:col-span-2">
          <Input type="email" {...form.register("billingEmail")} />
        </FormField>
        <FormField id="fp-addr" label="Billing address" error={e.billingAddress?.message} className="sm:col-span-2">
          <Textarea rows={2} maxLength={500} {...form.register("billingAddress")} />
        </FormField>
        <FormField id="fp-notes" label="Notes" error={e.notes?.message} className="sm:col-span-2">
          <Textarea rows={2} maxLength={2000} {...form.register("notes")} />
        </FormField>
      </fieldset>
      <ServerError message={serverError} className="sm:col-span-2" />
      {canWrite && (
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" size="sm" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}><Save /> Save billing profile</Button>
        </div>
      )}
    </form>
  );
}
