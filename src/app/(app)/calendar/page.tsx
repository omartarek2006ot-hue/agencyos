import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage() {
  await requireContext("calendar.read");
  return (
    <ModulePlaceholder
      eyebrow="Operations"
      title="Calendar"
      phase={2}
      description="Deadlines, launches, shoots, meetings and publishing in one calendar."
      features={["Month, week and day views", "Meetings, shoots, launches, publishing and approvals", "Linked to clients and projects", "Attendees"]}
    />
  );
}
