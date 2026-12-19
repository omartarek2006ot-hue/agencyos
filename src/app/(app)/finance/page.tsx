import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Financial Overview" };

export default async function FinancePage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Business Intelligence"
      title="Financial Overview"
      phase={3}
      description="Campaign performance, client results and MUSE's own finances \u2014 kept distinct."
      features={["Campaign revenue, ad spend, costs, profit, ROI and ROAS", "MUSE agency revenue and outstanding invoices", "Expected vs actual with variance", "Filters by client, campaign, date range, platform and currency", "Financial alerts"]}
    />
  );
}
