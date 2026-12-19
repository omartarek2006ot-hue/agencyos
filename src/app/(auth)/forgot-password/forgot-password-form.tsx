"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { FormMessage } from "@/components/shared/form-message";
import { callAction } from "@/lib/call-action";
import { requestPasswordReset } from "@/features/auth/actions";
import { forgotPasswordSchema, type ForgotPasswordInput } from "@/features/auth/schema";

export function ForgotPasswordForm() {
  const [msg, setMsg] = React.useState<{ tone: "error" | "info"; text: string } | null>(null);
  const form = useForm<ForgotPasswordInput>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setMsg(null);
    const res = await callAction(() => requestPasswordReset(values));
    setMsg(res.ok ? { tone: "info", text: res.message ?? "Check your inbox." } : { tone: "error", text: res.error });
  });
  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
      <FormField id="email" label="Email" error={form.formState.errors.email?.message}>
        <Input type="email" autoComplete="email" {...form.register("email")} />
      </FormField>
      <FormMessage tone={msg?.tone}>{msg?.text}</FormMessage>
      <Button type="submit" loading={form.formState.isSubmitting} className="w-full">Send reset link</Button>
    </form>
  );
}
