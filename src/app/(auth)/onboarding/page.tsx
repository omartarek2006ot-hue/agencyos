import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthState } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./onboarding-form";
import { signOut } from "@/features/auth/actions";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Set up your organization" };

export default async function OnboardingPage() {
  const state = await getAuthState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "ready") redirect("/dashboard");
  const supabase = await createClient();
  const { data: status } = await supabase.rpc("onboarding_status");
  const st = (status ?? {}) as { suspended?: boolean; can_create?: boolean; has_membership?: boolean };
  if (!st.can_create) {
    return (
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{st.suspended ? "Your access is suspended" : "Waiting for access"}</h2>
        <p className="mt-2 text-sm text-muted">
          {st.suspended
            ? "An administrator has suspended your access to this workspace. Contact them if you think this is a mistake."
            : "Your account is ready, but you haven't been added to an organization yet. Ask your administrator to add you from Users & Permissions."}
        </p>
        <p className="mt-2 text-sm text-muted">Signed in as {state.user.email}.</p>
        <form action={signOut} className="mt-6">
          <Button type="submit" variant="secondary">Sign out</Button>
        </form>
      </div>
    );
  }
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
