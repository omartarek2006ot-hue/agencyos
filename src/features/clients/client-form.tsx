"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Save, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { humanize, cn } from "@/lib/utils";
import {
  CLIENT_STATUSES, CONTRACT_TYPES, SERVICES, SOCIAL_LABELS, SOCIAL_NETWORKS, clientSchema, type ClientInput,
} from "./schema";
import { createClientFull, updateClient } from "./actions";
import type { ClientRecord } from "./queries";

export type ClientFormOptions = {
  members: { id: string; name: string }[];
  currencies: string[];
  baseCurrency: string;
};

function defaults(c: ClientRecord | undefined, baseCurrency: string): ClientInput {
  return {
    name: c?.name ?? "",
    industry: c?.industry ?? "",
    primaryContactName: c?.primary_contact_name ?? "",
    email: c?.email ?? "",
    phone: c?.phone ?? "",
    status: (c?.status as ClientInput["status"]) ?? "active",
    accountManagerId: c?.account_manager_id ?? "",
    startDate: c?.start_date ?? "",
    address: c?.address ?? "",
    website: c?.website ?? "",
    social: Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, c?.social_accounts?.[n] ?? ""])) as ClientInput["social"],
    services: c?.services ?? [],
    contractType: (c?.contract_type as ClientInput["contractType"]) ?? "",
    contractValue: c?.contract_value ?? "",
    contractCurrency: c?.contract_currency ?? baseCurrency,
    contractStartDate: c?.contract_start_date ?? "",
    contractEndDate: c?.contract_end_date ?? "",
    notes: c?.notes ?? "",
  };
}

export function ClientFormDialog({
  open,
  onOpenChange,
  client,
  options,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client?: ClientRecord;
  options: ClientFormOptions;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <ClientForm client={client} options={options} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-[11px] font-medium tracking-[0.12em] text-subtle uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

function ClientForm({ client, options, onDone }: { client?: ClientRecord; options: ClientFormOptions; onDone: () => void }) {
  const router = useRouter();
  const form = useForm<ClientInput>({
    resolver: zodResolver(clientSchema) as never,
    defaultValues: defaults(client, options.baseCurrency),
  });
  const { submit, serverError } = useActionSubmit(
    form,
    (v) => (client ? updateClient(client.id, v) : createClientFull(v)),
    (data) => {
      onDone();
      if (!client) router.push(`/clients/${data.id}`);
    },
  );
  const e = form.formState.errors;
  const services = useWatch({ control: form.control, name: "services" }) ?? [];
  const [custom, setCustom] = React.useState("");
  const allServices = Array.from(new Set([...SERVICES, ...services]));
  const toggle = (s: string) =>
    form.setValue("services", services.includes(s) ? services.filter((x) => x !== s) : [...services, s], { shouldDirty: true });
  const addCustom = () => {
    const v = custom.trim().slice(0, 80);
    if (v && !services.includes(v)) form.setValue("services", [...services, v], { shouldDirty: true });
    setCustom("");
  };

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{client ? `Edit ${client.name}` : "Add client"}</DialogTitle>
          <DialogDescription>Company details, contacts, services and contract.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-6">
          <Section title="Company">
            <FormField id="cf-name" label="Company name" error={e.name?.message} required className="sm:col-span-2">
              <Input autoFocus {...form.register("name")} />
            </FormField>
            <FormField id="cf-industry" label="Industry" error={e.industry?.message}>
              <Input placeholder="e.g. Beauty, F&B" {...form.register("industry")} />
            </FormField>
            <FormField id="cf-status" label="Status" error={e.status?.message}>
              <NativeSelect {...form.register("status")}>
                {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="cf-am" label="Account manager" error={e.accountManagerId?.message}>
              <NativeSelect {...form.register("accountManagerId")}>
                <option value="">Unassigned</option>
                {options.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="cf-start" label="Client since" error={e.startDate?.message}>
              <Input type="date" {...form.register("startDate")} />
            </FormField>
          </Section>

          <Section title="Contact">
            <FormField id="cf-contact" label="Primary contact" error={e.primaryContactName?.message}>
              <Input {...form.register("primaryContactName")} />
            </FormField>
            <FormField id="cf-email" label="Email" error={e.email?.message}>
              <Input type="email" {...form.register("email")} />
            </FormField>
            <FormField id="cf-phone" label="Phone" error={e.phone?.message}>
              <Input type="tel" {...form.register("phone")} />
            </FormField>
            <FormField id="cf-website" label="Website" error={e.website?.message}>
              <Input placeholder="example.com" {...form.register("website")} />
            </FormField>
            <FormField id="cf-address" label="Address" error={e.address?.message} className="sm:col-span-2">
              <Textarea rows={2} {...form.register("address")} />
            </FormField>
          </Section>

          <Section title="Social media">
            {SOCIAL_NETWORKS.map((n) => (
              <FormField key={n} id={`cf-social-${n}`} label={SOCIAL_LABELS[n]} error={e.social?.[n]?.message}>
                <Input placeholder="@handle or link" {...form.register(`social.${n}` as const)} />
              </FormField>
            ))}
          </Section>

          <fieldset>
            <legend className="mb-3 text-[11px] font-medium tracking-[0.12em] text-subtle uppercase">Services purchased</legend>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Services purchased">
              {allServices.map((s) => {
                const on = services.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(s)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs transition-colors",
                      on ? "border-gold/50 bg-gold-soft text-gold" : "border-border-strong text-muted hover:text-foreground",
                    )}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-2">
              <Input
                aria-label="Add another service"
                placeholder="Add another service"
                value={custom}
                maxLength={80}
                onChange={(ev) => setCustom(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") { ev.preventDefault(); addCustom(); }
                }}
                className="max-w-xs"
              />
              <Button type="button" variant="secondary" size="sm" className="h-9" onClick={addCustom} disabled={!custom.trim()}>
                <Plus /> Add
              </Button>
            </div>
            {e.services && <p className="mt-1 text-xs text-danger">Check the services list.</p>}
          </fieldset>

          <Section title="Contract">
            <FormField id="cf-ctype" label="Contract type" error={e.contractType?.message}>
              <NativeSelect {...form.register("contractType")}>
                <option value="">Not set</option>
                {CONTRACT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
              </NativeSelect>
            </FormField>
            <div className="grid grid-cols-[1fr_6.5rem] gap-2">
              <FormField id="cf-cvalue" label="Contract value" error={e.contractValue?.message}>
                <Input inputMode="decimal" placeholder="0.00" {...form.register("contractValue")} />
              </FormField>
              <FormField id="cf-ccur" label="Currency" error={e.contractCurrency?.message}>
                <NativeSelect {...form.register("contractCurrency")}>
                  {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
                </NativeSelect>
              </FormField>
            </div>
            <FormField id="cf-cstart" label="Contract start" error={e.contractStartDate?.message}>
              <Input type="date" {...form.register("contractStartDate")} />
            </FormField>
            <FormField id="cf-cend" label="Contract end" error={e.contractEndDate?.message}>
              <Input type="date" {...form.register("contractEndDate")} />
            </FormField>
          </Section>

          <FormField id="cf-notes" label="Internal notes" hint="Visible to your team only, never to the client." error={e.notes?.message}>
            <Textarea rows={4} {...form.register("notes")} />
          </FormField>
          <ServerError message={serverError} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}><X /> Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            {client ? <><Save /> Save changes</> : <><Plus /> Create client</>}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
