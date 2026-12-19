import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/page-header";
import { OrgSettingsForm } from "./org-settings-form";

export const metadata: Metadata = { title: "General Settings" };

export default async function GeneralSettingsPage() {
  const ctx = await requireContext();
  const supabase = await createClient();
  const { data: currencies } = await supabase.from("currencies").select("code, name").eq("is_active", true).order("code");
  const canEdit = ctx.permissions.has("settings.manage");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Settings"
        title="General Settings"
        description={canEdit ? "Organization identity, base currency and time zone." : "Only administrators can change these settings."}
      />
      <OrgSettingsForm
        canEdit={canEdit}
        currencies={currencies ?? []}
        defaults={{
          name: ctx.organization.name,
          tagline: ctx.organization.tagline ?? "",
          baseCurrency: ctx.organization.base_currency,
          timezone: ctx.organization.timezone,
        }}
      />
    </div>
  );
}
