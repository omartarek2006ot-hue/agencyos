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
