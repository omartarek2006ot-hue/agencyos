"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ORG_COOKIE, getAuthState } from "@/lib/auth/context";
import { serverFlags } from "@/lib/env";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { organizationSchema, signInSchema, signUpSchema, type OrganizationInput, type SignInInput, type SignUpInput } from "./schema";

function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export async function signIn(input: SignInInput, next?: string): Promise<ActionResult> {
  const result = await runAction(async () => {
    const data = signInSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword(data);
    if (error) {
      return { ok: false as const, error: error.code === "email_not_confirmed" ? "Please confirm your email address first." : "Invalid email or password." };
    }
    return { ok: true as const, data: undefined };
  });
  if (result.ok) redirect(safeNext(next));
  return result;
}

export async function signUp(input: SignUpInput): Promise<ActionResult<{ needsConfirmation: boolean }>> {
  if (!serverFlags.allowPublicSignup()) {
    return { ok: false, error: "Self sign-up is disabled. Ask an administrator to invite you." };
  }
  const result = await runAction(async () => {
    const data = signUpSchema.parse(input);
    const supabase = await createClient();
    const { data: res, error } = await supabase.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        data: { full_name: data.fullName },
        emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/auth/callback?next=/onboarding`,
      },
    });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const, data: { needsConfirmation: !res.session } };
  });
  if (result.ok && !result.data.needsConfirmation) redirect("/onboarding");
  return result;
}

export async function createOrganization(input: OrganizationInput): Promise<ActionResult> {
  const result = await runAction(async () => {
    const data = organizationSchema.parse(input);
    const state = await getAuthState();
    if (state.status === "anonymous") return { ok: false as const, error: "Please sign in again." };
    const supabase = await createClient();
    const { data: orgId, error } = await supabase.rpc("create_organization", {
      p_name: data.name,
      p_slug: data.slug,
      p_base_currency: data.baseCurrency,
      p_tagline: data.tagline || null,
    });
    if (error) {
      return { ok: false as const, error: error.code === "23505" ? "That slug is already taken." : dbErrorMessage(error) };
    }
    (await cookies()).set(ORG_COOKIE, String(orgId), { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
    return { ok: true as const, data: undefined };
  });
  if (result.ok) redirect("/dashboard");
  return result;
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete(ORG_COOKIE);
  redirect("/login");
}

export async function switchOrganization(orgId: string) {
  const state = await getAuthState();
  if (state.status !== "ready" || !state.context.memberships.some((m) => m.organization.id === orgId)) return;
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  revalidatePath("/", "layout");
  redirect("/dashboard");
}
