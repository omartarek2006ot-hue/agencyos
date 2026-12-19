"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { FormMessage } from "@/components/shared/form-message";
import { callAction } from "@/lib/call-action";
import { setNewPassword } from "@/features/auth/actions";
import { newPasswordSchema, type NewPasswordInput } from "@/features/auth/schema";

export function NewPasswordForm() {
  const [error, setError] = React.useState<string | null>(null);
  const form = useForm<NewPasswordInput>({ resolver: zodResolver(newPasswordSchema), defaultValues: { password: "", confirm: "" } });
  const e = form.formState.errors;
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    const res = await callAction(() => setNewPassword(values));
    if (!res.ok) setError(res.error);
  });
  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
      <FormField id="password" label="New password" error={e.password?.message} hint="At least 10 characters, with a letter and a number.">
        <Input type="password" autoComplete="new-password" {...form.register("password")} />
      </FormField>
      <FormField id="confirm" label="Confirm new password" error={e.confirm?.message}>
        <Input type="password" autoComplete="new-password" {...form.register("confirm")} />
      </FormField>
      <FormMessage>{error}</FormMessage>
      <Button type="submit" loading={form.formState.isSubmitting} className="w-full">Update password</Button>
    </form>
  );
}
