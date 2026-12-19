import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Production Manager" };

export default async function StudioProductionPage() {
  await requireContext("creative.read");
  return (
    <ModulePlaceholder
      eyebrow="Creative Studio"
      title="Production Manager"
      phase={4}
      description="Schedule and track shoots and edits."
      features={["Photography sessions and video shoots", "Editing stages", "Production assignments", "Delivery tracking"]}
    />
  );
}
