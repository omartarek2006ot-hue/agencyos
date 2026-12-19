import type { Metadata } from "next";
import Link from "next/link";
import { serverFlags } from "@/lib/env";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Sign in</h2>
      <p className="mt-1 text-sm text-muted">Welcome back. Sign in to your workspace.</p>
      {error && (
        <p role="alert" className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error === "auth" ? "Your sign-in link is invalid or has expired." : "Please sign in to continue."}
        </p>
      )}
      <LoginForm next={next} />
      <p className="mt-4 text-center text-[13px]">
        <Link href="/forgot-password" className="text-muted hover:text-gold">
          Forgot your password?
        </Link>
      </p>
      {serverFlags.allowPublicSignup() && (
        <p className="mt-6 text-center text-[13px] text-muted">
          Setting up a new workspace?{" "}
          <Link href="/signup" className="text-gold hover:underline">
            Create an account
          </Link>
        </p>
      )}
    </div>
  );
}
