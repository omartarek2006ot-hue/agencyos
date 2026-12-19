import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { NewPasswordForm } from "./new-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login?error=auth");
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Choose a new password</h2>
      <p className="mt-1 text-sm text-muted">For {data.user.email}</p>
      <NewPasswordForm />
    </div>
  );
}
