"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Coins, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { formatDate } from "@/lib/tz";
import { rateSchema, type RateInput } from "./schema";
import { deleteRate, saveRate } from "./actions";
import type { RateRow } from "./queries";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

function RateForm({ currencies, baseCurrency, today, onDone }: { currencies: string[]; baseCurrency: string; today: string; onDone: () => void }) {
  const choices = currencies.filter((c) => c !== baseCurrency);
  const form = useForm<RateInput>({
    resolver: zodResolver(rateSchema) as never,
    defaultValues: { currency: choices[0] ?? "", rate: "", effectiveDate: today, source: "", notes: "" },
  });
  const { submit, serverError } = useActionSubmit(form, saveRate, () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Add exchange rate</DialogTitle>
          <DialogDescription>
            How many {baseCurrency} one unit of the currency is worth from this date. Entries freeze the rate in force on their
            own date when recorded; adding or deleting a rate later never changes them.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="rt-cur" label="Currency" error={e.currency?.message} required>
            <NativeSelect {...form.register("currency")}>
              {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rt-rate" label={`Rate (in ${baseCurrency})`} error={e.rate?.message} required>
            <Input inputMode="decimal" placeholder="48.25" {...form.register("rate")} />
          </FormField>
          <FormField id="rt-date" label="Effective from" error={e.effectiveDate?.message} required>
            <Input type="date" {...form.register("effectiveDate")} />
          </FormField>
          <FormField id="rt-source" label="Source" error={e.source?.message} hint="e.g. Central Bank of Egypt">
            <Input maxLength={80} {...form.register("source")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save rate</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function AddRateButton(props: { currencies: string[]; baseCurrency: string; today: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus /> Add rate</Button>
      <Dialog open={open} onOpenChange={setOpen}>{open && <RateForm {...props} onDone={() => setOpen(false)} />}</Dialog>
    </>
  );
}

export function RatesTable({ rows, baseCurrency, canWrite }: { rows: RateRow[]; baseCurrency: string; canWrite: boolean }) {
  const router = useRouter();
  if (rows.length === 0) {
    return (
      <EmptyState icon={Coins} title="No exchange rates yet"
        description={`Everything in ${baseCurrency} needs no rate. Add a rate before recording money in another currency.`} />
    );
  }
  return (
    <Table>
      <THead>
        <TR className="hover:bg-transparent">
          <TH className="pl-5">Currency</TH>
          <TH className="text-right">Rate to {baseCurrency}</TH>
          <TH>Effective from</TH>
          <TH className="hidden sm:table-cell">Source</TH>
          {canWrite && <TH className="w-12 pr-5"><span className="sr-only">Actions</span></TH>}
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.id}>
            <TD className="pl-5 font-medium">{r.currency}</TD>
            <TD className="tabular text-right">{r.rate_to_base}</TD>
            <TD className="tabular text-muted">{formatDate(r.effective_date)}</TD>
            <TD className="hidden text-muted sm:table-cell">{r.source}</TD>
            {canWrite && (
              <TD className="pr-5">
                <ConfirmDialog
                  trigger={<Button variant="ghost" size="icon-sm" aria-label={`Delete ${r.currency} rate from ${formatDate(r.effective_date)}`}><Trash2 /></Button>}
                  title="Delete exchange rate?"
                  description={`${r.currency} ${r.rate_to_base} from ${formatDate(r.effective_date)}. Entries already recorded keep their frozen rate; new entries will use the next applicable rate.`}
                  confirmLabel="Delete rate"
                  onConfirm={async () => {
                    const res = await callAction(() => deleteRate(r.id));
                    if (!res.ok) throw new ActionError(res.error);
                    toast.success(res.message ?? "Deleted");
                    router.refresh();
                  }}
                />
              </TD>
            )}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
