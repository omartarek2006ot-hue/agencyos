import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "AI Assistant" };

export default async function AiPage() {
  await requireContext("ai.use");
  return (
    <ModulePlaceholder
      eyebrow="Intelligence"
      title="AI Assistant"
      phase={6}
      description="Answers grounded only in your authorized AgencyOS data."
      features={["Client and campaign performance summaries", "Budget overrun and under-performance detection", "Campaign briefs and reports", "Team workload summaries", "Never invents figures or integration status"]}
    />
  );
}
