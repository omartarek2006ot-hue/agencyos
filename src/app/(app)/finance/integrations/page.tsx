import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Advertising Integrations" };

export default async function FinanceIntegrationsPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Advertising Integrations"
      phase={5}
      description="Meta, Google Ads and TikTok performance data."
      features={["OAuth connections with secure token storage", "Account selection and campaign mapping", "Daily performance imports and manual sync", "Platform-reported values kept separate from AgencyOS metrics", "CSV / Excel imports with preview"]}
    />
  );
}
