import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Tasks" };

export default async function TasksPage() {
  await requireContext("tasks.read");
  return (
    <ModulePlaceholder
      eyebrow="Operations"
      title="Tasks"
      phase={2}
      description="Track every task from brief to delivery."
      features={["List, Kanban and calendar views", "Assignees, deadlines, priorities and statuses", "Attachments and comments", "Links to clients and projects", "Completion tracking"]}
    />
  );
}
