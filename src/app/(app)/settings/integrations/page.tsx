import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Integrations" };

export default async function SettingsIntegrationsPage() {
  await requireContext("integrations.manage");
  return (
    <ModulePlaceholder
      eyebrow="Settings"
      title="Integrations"
      phase={5}
      description="Connect external platforms."
      features={["Meta Marketing API", "Google Ads API", "TikTok Business API", "Connection health and error logs"]}
    />
  );
}
