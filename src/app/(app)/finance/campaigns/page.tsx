import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Campaign Financials" };

export default async function FinanceCampaignsPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Campaign Financials"
      phase={3}
      description="Expected versus actual for every campaign."
      features={["Revenue, ad spend, production, influencer and other costs", "Profit, ROI, ROAS and margin", "Budget breakdown and spending progress", "Variance and percentage variance"]}
    />
  );
}
