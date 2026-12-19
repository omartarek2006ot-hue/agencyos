import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Notifications" };

export default async function SettingsNotificationsPage() {
  await requireContext("dashboard.view");
  return (
    <ModulePlaceholder
      eyebrow="Settings"
      title="Notifications"
      phase={5}
      description="Choose what you're notified about."
      features={["Task assignments and due dates", "Approval requests", "Invoice and payment events", "Financial alerts"]}
    />
  );
}
