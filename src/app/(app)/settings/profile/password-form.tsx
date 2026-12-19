"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { callAction } from "@/lib/call-action";
import { changePassword } from "@/features/auth/actions";
import { changePasswordSchema, type ChangePasswordInput } from "@/features/auth/schema";

export function PasswordForm() {
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", password: "", confirm: "" },
  });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (values) => {
    const res = await callAction(() => changePassword(values));
    if (res.ok) {
      toast.success(res.message);
      form.reset();
    } else {
      if (res.fieldErrors?.currentPassword) form.setError("currentPassword", { message: res.fieldErrors.currentPassword[0] });
      else toast.error(res.error);
    }
  });
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <div>
          <CardTitle>Password</CardTitle>
          <CardDescription>If an administrator gave you a temporary password, change it here.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="grid gap-4">
          <FormField id="pw-current" label="Current password" error={e.currentPassword?.message} required>
            <Input type="password" autoComplete="current-password" {...form.register("currentPassword")} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="pw-new" label="New password" error={e.password?.message} required>
              <Input type="password" autoComplete="new-password" {...form.register("password")} />
            </FormField>
            <FormField id="pw-confirm" label="Confirm new password" error={e.confirm?.message} required>
              <Input type="password" autoComplete="new-password" {...form.register("confirm")} />
            </FormField>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={form.formState.isSubmitting}>Update password</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
