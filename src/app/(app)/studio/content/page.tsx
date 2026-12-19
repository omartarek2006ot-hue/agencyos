import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Content Planner" };

export default async function StudioContentPage() {
  await requireContext("creative.read");
  return (
    <ModulePlaceholder
      eyebrow="Creative Studio"
      title="Content Planner"
      phase={4}
      description="Plan monthly content across platforms."
      features={["Monthly content calendar", "Platform, content type and publish date", "Captions and assigned creators", "Content status workflow"]}
    />
  );
}
