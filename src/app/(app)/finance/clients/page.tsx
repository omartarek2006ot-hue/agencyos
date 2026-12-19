import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Client Financials" };

export default async function FinanceClientsPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Client Financials"
      phase={3}
      description="A financial dashboard for every client."
      features={["Attributed revenue, investment and campaign costs", "Agency fees, profit, ROI and ROAS", "Invoices outstanding and payments received", "Campaign comparison and history"]}
    />
  );
}
