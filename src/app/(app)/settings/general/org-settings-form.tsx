"use client";

import * as React from "react";
import { callAction } from "@/lib/call-action";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { updateOrganization } from "@/features/settings/actions";
import { orgSettingsSchema, type OrgSettingsInput } from "@/features/settings/schema";

const TIMEZONES = ["Africa/Cairo", "Asia/Dubai", "Asia/Riyadh", "Europe/London", "Europe/Paris", "America/New_York", "UTC"];

export function OrgSettingsForm({
  defaults, currencies, canEdit,
}: {
  defaults: OrgSettingsInput;
  currencies: { code: string; name: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const form = useForm<OrgSettingsInput>({ resolver: zodResolver(orgSettingsSchema) as never, defaultValues: defaults });
  const e = form.formState.errors;
  const tzs = TIMEZONES.includes(defaults.timezone) ? TIMEZONES : [defaults.timezone, ...TIMEZONES];

  const submit = form.handleSubmit(async () => {
    const res = await callAction(() => updateOrganization(form.getValues()));
    if (res.ok) {
      toast.success(res.message);
      form.reset(form.getValues());
      router.refresh();
    } else toast.error(res.error);
  });

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <div>
          <CardTitle>Organization</CardTitle>
          <CardDescription>
            Changing the base currency affects how new reports are consolidated. Historical documents keep the exchange rate frozen at the time they were recorded.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate>
          <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
            <FormField id="o-name" label="Organization name" error={e.name?.message} required>
              <Input {...form.register("name")} />
            </FormField>
            <FormField id="o-tagline" label="Tagline" error={e.tagline?.message}>
              <Input {...form.register("tagline")} />
            </FormField>
            <FormField id="o-currency" label="Base currency" error={e.baseCurrency?.message}>
              <NativeSelect {...form.register("baseCurrency")}>
                {currencies.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="o-tz" label="Time zone" error={e.timezone?.message}>
              <NativeSelect {...form.register("timezone")}>
                {tzs.map((t) => <option key={t} value={t}>{t}</option>)}
              </NativeSelect>
            </FormField>
            {canEdit && (
              <div className="flex justify-end sm:col-span-2">
                <Button type="submit" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}>
                  Save changes
                </Button>
              </div>
            )}
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}
