import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { ModulePlaceholder } from "@/components/shared/module-placeholder";

export const metadata: Metadata = { title: "Forecasting" };

export default async function FinanceForecastingPage() {
  await requireContext("finance.read");
  return (
    <ModulePlaceholder
      eyebrow="Financial Intelligence"
      title="Forecasting"
      phase={5}
      description="Revenue and spend forecasts."
      features={["Revenue and expense forecasts", "Pipeline-based projections", "Scenario comparison"]}
    />
  );
}
