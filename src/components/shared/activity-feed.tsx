import { formatDistanceToNowStrict, parseISO } from "date-fns";
import { Activity } from "lucide-react";
import { Avatar } from "@/components/ui/misc";
import { EmptyState } from "@/components/shared/empty-state";
import { humanize } from "@/lib/utils";

export type FeedItem = {
  id: number;
  verb: string;
  entity_type: string;
  entity_label: string | null;
  metadata: { from?: string; to?: string } | null;
  created_at: string;
  actor: { full_name: string; avatar_url: string | null } | null;
};

const NOUN: Record<string, string> = { event: "event", member: "member", milestone: "milestone", deliverable: "deliverable" };

export function describeActivity(a: FeedItem) {
  const label = a.entity_label ? <span className="font-medium">“{a.entity_label}”</span> : null;
  const type = NOUN[a.entity_type] ?? a.entity_type;
  if (a.entity_type === "comment") {
    if (a.verb === "created") return <>commented {label}</>;
    if (a.verb === "deleted") return <>deleted a comment</>;
    return <>edited a comment</>;
  }
  if (a.entity_type === "attachment") {
    return a.verb === "deleted" ? <>removed file {label}</> : <>uploaded {label}</>;
  }
  switch (a.verb) {
    case "created": return <>created {type} {label}</>;
    case "deleted": return <>deleted {type} {label}</>;
    case "completed": return <>completed {type} {label}</>;
    case "status_changed":
      return <>moved {type} {label} to <span className="text-gold">{a.metadata?.to === "todo" ? "To Do" : humanize(a.metadata?.to ?? "")}</span></>;
    default: return <>updated {type} {label}</>;
  }
}

export function ActivityFeed({ items, emptyDescription }: { items: FeedItem[]; emptyDescription?: string }) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={Activity}
        compact
        title="No activity yet"
        description={emptyDescription ?? "Changes to clients, projects, tasks and events show up here."}
      />
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {items.map((a) => (
        <li key={a.id} className="flex gap-2.5">
          <Avatar name={a.actor?.full_name || "System"} src={a.actor?.avatar_url} size={24} className="mt-0.5" />
          <div className="min-w-0 text-[13px] leading-snug">
            <p className="break-words text-foreground/90">
              <span className="font-medium">{a.actor?.full_name || "System"}</span> {describeActivity(a)}
            </p>
            <p className="mt-0.5 text-xs text-subtle">
              <time dateTime={a.created_at}>{formatDistanceToNowStrict(parseISO(a.created_at), { addSuffix: true })}</time>
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
