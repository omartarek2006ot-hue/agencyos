import { Badge } from "@/components/ui/badge";
import { humanize } from "@/lib/utils";
import { platformLabel } from "./schema";

type Tone = "neutral" | "gold" | "success" | "danger" | "warning" | "info";

export const CONTENT_TONE: Record<string, Tone> = {
  idea: "neutral", drafting: "info", in_review: "gold", changes_requested: "warning",
  approved: "success", scheduled: "info", published: "success", cancelled: "neutral",
};
const STAGE: Record<string, Tone> = {
  planning: "neutral", pre_production: "info", shooting: "gold", editing: "info", review: "gold", delivered: "success", cancelled: "neutral",
};
export const APPROVAL_TONE: Record<string, Tone> = {
  pending: "gold", changes_requested: "warning", approved: "success", rejected: "danger", withdrawn: "neutral",
};

export function ContentStatusBadge({ status }: { status: string }) {
  return <Badge tone={CONTENT_TONE[status] ?? "neutral"} dot>{humanize(status)}</Badge>;
}
export function StageBadge({ stage }: { stage: string }) {
  return <Badge tone={STAGE[stage] ?? "neutral"} dot>{humanize(stage)}</Badge>;
}
export function ApprovalStatusBadge({ status }: { status: string }) {
  return <Badge tone={APPROVAL_TONE[status] ?? "neutral"} dot>{status === "pending" ? "Awaiting review" : humanize(status)}</Badge>;
}
export function PlatformBadge({ platform }: { platform: string }) {
  return <Badge tone="neutral">{platformLabel(platform)}</Badge>;
}
export function AudienceBadge({ audience }: { audience: string }) {
  return <Badge tone={audience === "client" ? "info" : "neutral"}>{audience === "client" ? "Client review" : "Internal review"}</Badge>;
}
