import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Media Library" };

export default async function StudioMediaPage() {
  await requireContext("creative.read");
  return (
    <ModulePlaceholder
      eyebrow="Creative Studio"
      title="Media Library"
      phase={4}
      description="All creative assets, organized by client and project."
      features={["Image and video uploads to Supabase Storage", "Organize by client and project", "Search, filter and preview", "File metadata"]}
    />
  );
}
