import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Revenue & Expenses" };

export default async function FinanceLedgerPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Revenue & Expenses"
      phase={3}
      description="Manual entry of campaign revenue and expenses."
      features={["Revenue with attribution and verification status", "Expenses with categories, payment status and receipts", "Refunds and order references", "Audit trail for every change"]}
    />
  );
}
