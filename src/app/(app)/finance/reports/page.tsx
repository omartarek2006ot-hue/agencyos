import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Financial Reports" };

export default async function FinanceReportsPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Financial Reports"
      phase={3}
      description="Exportable financial reports."
      features={["Client, campaign, date-range and agency-wide reports", "PDF and Excel export"]}
    />
  );
}
