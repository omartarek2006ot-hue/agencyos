import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthState } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Set up your organization" };

export default async function OnboardingPage() {
  const state = await getAuthState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "ready") redirect("/dashboard");
  const supabase = await createClient();
  const { data: currencies } = await supabase.from("currencies").select("code, name").eq("is_active", true).order("code");
  return (
    <div>
      <p className="mb-2 text-[11px] font-medium tracking-[0.16em] text-gold uppercase">Step 2 of 2</p>
      <h2 className="text-xl font-semibold tracking-tight">Set up your organization</h2>
      <p className="mt-1 text-sm text-muted">You will be its owner. Team members can be added afterwards.</p>
      <OnboardingForm currencies={currencies ?? [{ code: "EGP", name: "Egyptian Pound" }]} />
    </div>
  );
}
