"use client";

import * as React from "react";
import { callAction } from "@/lib/call-action";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { signUp } from "@/features/auth/actions";
import { signUpSchema, type SignUpInput } from "@/features/auth/schema";

export function SignUpForm() {
  const [message, setMessage] = React.useState<{ tone: "error" | "info"; text: string } | null>(null);
  const form = useForm<SignUpInput>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { fullName: "", email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setMessage(null);
    const res = await callAction(() => signUp(values));
    if (!res) return;
    if (!res.ok) setMessage({ tone: "error", text: res.error });
    else if (res.data.needsConfirmation) setMessage({ tone: "info", text: "Check your inbox to confirm your email address." });
  });

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
      <FormField id="fullName" label="Full name" error={errors.fullName?.message}>
        <Input autoComplete="name" {...form.register("fullName")} />
      </FormField>
      <FormField id="email" label="Work email" error={errors.email?.message}>
        <Input type="email" autoComplete="email" {...form.register("email")} />
      </FormField>
      <FormField id="password" label="Password" error={errors.password?.message} hint="At least 10 characters, with a letter and a number.">
        <Input type="password" autoComplete="new-password" {...form.register("password")} />
      </FormField>
      {message && (
        <p
          role="alert"
          className={
            message.tone === "error"
              ? "rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger"
              : "rounded-md border border-gold/30 bg-gold-soft px-3 py-2 text-[13px] text-gold"
          }
        >
          {message.text}
        </p>
      )}
      <Button type="submit" loading={isSubmitting} className="mt-1 w-full">
        Create account
      </Button>
    </form>
  );
}
