import { redirect } from "next/navigation";
import { getAuthState } from "@/lib/auth/context";
import { signOut } from "@/features/auth/actions";
import { Button } from "@/components/ui/button";

export default async function PortalPage() {
  const state = await getAuthState();
  if (state.status !== "ready") redirect("/login");
  if (state.context.role !== "client") redirect("/dashboard");
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6">
      <p className="text-[11px] font-medium tracking-[0.16em] text-gold uppercase">{state.context.organization.name} client portal</p>
      <h1 className="mt-2 text-xl font-semibold">Your portal is being prepared</h1>
      <p className="mt-2 text-sm text-muted">
        The client portal (approvals, deliverables and reports) is scheduled for Phase 4. Your account is active and ready.
      </p>
      <form action={signOut} className="mt-6">
        <Button variant="secondary" type="submit">Sign out</Button>
      </form>
    </main>
  );
}
