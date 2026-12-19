import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Approvals" };

export default async function StudioApprovalsPage() {
  await requireContext("creative.read");
  return (
    <ModulePlaceholder
      eyebrow="Creative Studio"
      title="Approvals"
      phase={4}
      description="Client and internal approvals for deliverables."
      features={["Submit deliverables for review", "Comments and revision requests", "Approve or reject", "Full approval history", "Client portal access"]}
    />
  );
}
