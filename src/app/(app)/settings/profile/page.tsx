import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shared/page-header";
import { ProfileForm } from "./profile-form";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "My profile" };

export default async function ProfilePage() {
  const ctx = await requireContext();
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("full_name, phone").eq("id", ctx.user.id).single();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Settings" title="My profile" description={`${ctx.user.email} · ${ROLE_LABELS[ctx.role]} at ${ctx.organization.name}`} />
      <ProfileForm defaults={{ fullName: data?.full_name ?? "", phone: data?.phone ?? "" }} />
      <PasswordForm />
    </div>
  );
}
