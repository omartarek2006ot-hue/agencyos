import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <p className="text-[11px] font-medium tracking-[0.16em] text-gold uppercase">404</p>
      <h1 className="mt-2 text-lg font-semibold">Page not found</h1>
      <Link href="/dashboard" className="mt-6 text-sm text-gold hover:underline">Back to dashboard</Link>
    </main>
  );
}
