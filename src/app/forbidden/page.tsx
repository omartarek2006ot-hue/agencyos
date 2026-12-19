import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <ShieldAlert className="mb-4 size-6 text-gold" aria-hidden />
      <h1 className="text-lg font-semibold">You don&apos;t have access to this page</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">Your role doesn&apos;t include the permission this page requires. Ask an administrator if you need access.</p>
      <Link href="/dashboard" className="mt-6 text-sm text-gold hover:underline">Back to dashboard</Link>
    </main>
  );
}
