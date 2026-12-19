"use client";

import * as React from "react";
import { callAction } from "@/lib/call-action";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { createOrganization } from "@/features/auth/actions";
import { organizationSchema, type OrganizationInput } from "@/features/auth/schema";
import { slugify } from "@/lib/utils";

export function OnboardingForm({ currencies }: { currencies: { code: string; name: string }[] }) {
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<OrganizationInput>({
    resolver: zodResolver(organizationSchema),
    defaultValues: { name: "MUSE", slug: "muse", tagline: "Creating Influence", baseCurrency: "EGP" },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const res = await callAction(() => createOrganization(values));
    if (res && !res.ok) setServerError(res.error);
  });

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
      <FormField id="name" label="Organization name" error={errors.name?.message} required>
        <Input
          {...form.register("name", {
            onChange: (e) => {
              if (!dirtyFields.slug) form.setValue("slug", slugify(e.target.value));
            },
          })}
        />
      </FormField>
      <FormField id="slug" label="Workspace slug" error={errors.slug?.message} hint="Used in links. Lowercase letters, numbers, hyphens." required>
        <Input {...form.register("slug")} />
      </FormField>
      <FormField id="tagline" label="Tagline" error={errors.tagline?.message}>
        <Input {...form.register("tagline")} />
      </FormField>
      <FormField id="baseCurrency" label="Base currency" error={errors.baseCurrency?.message} hint="Reports are consolidated in this currency." required>
        <NativeSelect {...form.register("baseCurrency")}>
          {currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} — {c.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      {serverError && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {serverError}
        </p>
      )}
      <Button type="submit" loading={isSubmitting} className="mt-1 w-full">
        Create organization
      </Button>
    </form>
  );
}
