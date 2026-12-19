import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Invoices & Payments" };

export default async function FinanceInvoicesPage() {
  await requireContext("invoices.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Invoices & Payments"
      phase={3}
      description="MUSE's billing to clients. The database layer is already live."
      features={["Invoices with line items, taxes and discounts", "Draft \u2192 Sent \u2192 Partially paid \u2192 Paid / Overdue / Cancelled", "Partial payments and outstanding balances", "PDF invoices"]}
    />
  );
}
