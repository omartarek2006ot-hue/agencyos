import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Reset your password</h2>
      <p className="mt-1 text-sm text-muted">Enter your work email and we&apos;ll send you a reset link.</p>
      <ForgotPasswordForm />
      <p className="mt-6 text-center text-[13px]">
        <Link href="/login" className="text-gold hover:underline">Back to sign in</Link>
      </p>
    </div>
  );
}
