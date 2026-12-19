"use client";

import { useRouter } from "next/navigation";
import { callAction } from "@/lib/call-action";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { updateProfile } from "@/features/settings/actions";
import { profileSchema, type ProfileInput } from "@/features/settings/schema";

export function ProfileForm({ defaults }: { defaults: ProfileInput }) {
  const router = useRouter();
  const form = useForm<ProfileInput>({ resolver: zodResolver(profileSchema) as never, defaultValues: defaults });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async () => {
    const res = await callAction(() => updateProfile(form.getValues()));
    if (res.ok) {
      toast.success(res.message);
      form.reset(form.getValues());
      router.refresh();
    } else toast.error(res.error);
  });
  return (
    <Card className="max-w-xl">
      <CardContent className="pt-5">
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          <FormField id="pr-name" label="Full name" error={e.fullName?.message} required>
            <Input {...form.register("fullName")} />
          </FormField>
          <FormField id="pr-phone" label="Phone" error={e.phone?.message}>
            <Input type="tel" {...form.register("phone")} />
          </FormField>
          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}>Save</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
