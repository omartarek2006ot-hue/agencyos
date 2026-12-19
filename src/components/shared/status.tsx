import { Badge } from "@/components/ui/badge";
import { humanize } from "@/lib/utils";

type Tone = "neutral" | "gold" | "success" | "danger" | "warning" | "info";

const TASK: Record<string, Tone> = { todo: "neutral", in_progress: "info", in_review: "gold", completed: "success", blocked: "danger" };
const PROJECT: Record<string, Tone> = { planning: "neutral", active: "info", on_hold: "warning", completed: "success", cancelled: "danger" };
const PRIORITY: Record<string, Tone> = { low: "neutral", medium: "info", high: "warning", urgent: "danger" };

export function TaskStatusBadge({ status }: { status: string }) {
  return <Badge tone={TASK[status] ?? "neutral"} dot>{status === "todo" ? "To Do" : humanize(status)}</Badge>;
}
export function ProjectStatusBadge({ status }: { status: string }) {
  return <Badge tone={PROJECT[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function PriorityBadge({ priority }: { priority: string }) {
  return <Badge tone={PRIORITY[priority] ?? "neutral"}>{humanize(priority)}</Badge>;
}

const CLIENT: Record<string, Tone> = { lead: "neutral", onboarding: "gold", active: "success", paused: "warning", churned: "danger", archived: "neutral" };
const DELIVERABLE: Record<string, Tone> = { not_started: "neutral", in_progress: "info", in_review: "gold", approved: "success", delivered: "success" };
const AVAILABILITY: Record<string, Tone> = { available: "success", busy: "warning", on_leave: "info", unavailable: "danger" };
const INVOICE: Record<string, Tone> = { draft: "neutral", sent: "info", partially_paid: "gold", paid: "success", overdue: "danger", cancelled: "neutral" };

export function ClientStatusBadge({ status }: { status: string }) {
  return <Badge tone={CLIENT[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function DeliverableStatusBadge({ status }: { status: string }) {
  return <Badge tone={DELIVERABLE[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function AvailabilityBadge({ status }: { status: string }) {
  return <Badge tone={AVAILABILITY[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function InvoiceStatusBadge({ status }: { status: string }) {
  return <Badge tone={INVOICE[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
