import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Projects & Campaigns" };

export default async function ProjectsPage() {
  await requireContext("projects.read");
  return (
    <ModulePlaceholder
      eyebrow="Operations"
      title="Projects & Campaigns"
      phase={2}
      description="Plan and run projects and marketing campaigns for every client."
      features={["Projects and campaigns per client", "Types: social, branding, photo, video, ads, strategy, design, custom", "Milestones, deliverables, files and comments", "Assigned team, budget and priority", "Linked tasks and financial records"]}
    />
  );
}
