import { connection } from "next/server";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";

export default async function SetupPage() {
  await connection(); // read env flags at request time, not build time
  if (isSupabaseConfigured()) redirect("/dashboard");
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6">
      <p className="mb-2 text-[11px] font-medium tracking-[0.16em] text-gold uppercase">AgencyOS setup</p>
      <h1 className="text-2xl font-semibold tracking-tight">Connect your Supabase project</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        AgencyOS needs a Supabase project before it can run. Copy <code className="text-foreground">.env.example</code> to{" "}
        <code className="text-foreground">.env.local</code>, fill in your project URL and keys, apply the migrations in{" "}
        <code className="text-foreground">supabase/migrations</code>, then restart the server.
      </p>
      <ol className="mt-6 list-decimal space-y-2 pl-5 text-sm text-muted">
        <li>NEXT_PUBLIC_SUPABASE_URL</li>
        <li>NEXT_PUBLIC_SUPABASE_ANON_KEY</li>
        <li>SUPABASE_SERVICE_ROLE_KEY (server only — never exposed to the browser)</li>
      </ol>
      <p className="mt-6 text-sm text-muted">See README.md for the full walkthrough.</p>
    </main>
  );
}
