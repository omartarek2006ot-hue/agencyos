import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { serverFlags } from "@/lib/env";
import { SignUpForm } from "./signup-form";

export const metadata: Metadata = { title: "Create account" };

export default async function SignUpPage() {
  await connection(); // read env flags at request time, not build time
  if (!serverFlags.allowPublicSignup()) {
    return (
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Invitation required</h2>
        <p className="mt-2 text-sm text-muted">
          Self sign-up is disabled for this workspace. Ask your administrator to add you from Users &amp; Permissions.
        </p>
        <Link href="/login" className="mt-6 inline-block text-sm text-gold hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Create your account</h2>
      <p className="mt-1 text-sm text-muted">You&apos;ll set up your organization next.</p>
      <SignUpForm />
      <p className="mt-6 text-center text-[13px] text-muted">
        Already have an account?{" "}
        <Link href="/login" className="text-gold hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
