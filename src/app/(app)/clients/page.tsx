import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  await requireContext("clients.read");
  return (
    <ModulePlaceholder
      eyebrow="Operations"
      title="Clients"
      phase={2}
      description="Your client relationships, contracts and history in one place."
      features={["Client directory with search, filters and sorting", "Client profiles with tabs: overview, projects, campaigns, financials, activity", "Contacts, social accounts and services purchased", "Assigned account managers and contract tracking", "Create, edit and delete with confirmations"]}
    />
  );
}
