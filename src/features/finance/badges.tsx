import { Badge } from "@/components/ui/badge";
import { humanize } from "@/lib/utils";
import type { PerformanceStatus } from "@/lib/finance/calc";
import { STATUS_LABEL } from "@/lib/finance/calc";
import { ATTRIBUTION_LABEL, VERIFICATION_LABEL } from "./schema";

type Tone = "neutral" | "gold" | "success" | "danger" | "warning" | "info";

const VERIFY: Record<string, Tone> = { unverified: "warning", verified: "success", disputed: "danger" };
const ATTR: Record<string, Tone> = { attributed: "gold", partially_attributed: "info", unattributed: "neutral" };
const PAY: Record<string, Tone> = { unpaid: "warning", partially_paid: "info", paid: "success" };
const PERF: Record<PerformanceStatus, Tone> = { no_activity: "neutral", over_budget: "danger", loss: "danger", below_plan: "warning", on_track: "success" };

export function VerificationBadge({ status }: { status: string }) {
  return <Badge tone={VERIFY[status] ?? "neutral"} dot>{VERIFICATION_LABEL[status as keyof typeof VERIFICATION_LABEL] ?? humanize(status)}</Badge>;
}
export function AttributionBadge({ status }: { status: string }) {
  return <Badge tone={ATTR[status] ?? "neutral"}>{ATTRIBUTION_LABEL[status as keyof typeof ATTRIBUTION_LABEL] ?? humanize(status)}</Badge>;
}
export function ExpensePaymentBadge({ status }: { status: string }) {
  return <Badge tone={PAY[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function PerformanceBadge({ status }: { status: PerformanceStatus }) {
  return <Badge tone={PERF[status]} dot>{STATUS_LABEL[status]}</Badge>;
}
/** Marks where a figure comes from, so no number is shown without its basis. */
export function SourceNote({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-4 text-subtle">{children}</p>;
}
