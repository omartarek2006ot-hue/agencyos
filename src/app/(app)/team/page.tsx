import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  await requireContext("team.read");
  return (
    <ModulePlaceholder
      eyebrow="Operations"
      title="Team"
      phase={2}
      description="Employees, freelancers, availability and workload."
      features={["Team directory with profiles", "Departments, job titles and roles", "Active projects and assigned tasks", "Availability and workload views"]}
    />
  );
}
