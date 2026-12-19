import { CheckCircle2, Lock, MessageSquare, RotateCcw, Send, XCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatInTz } from "@/lib/tz";
import { formatBytes } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { AssetPreview, DownloadAssetButton, KindIcon } from "./media-library";
import type { ApprovalDecision, ApprovalRound } from "./queries";

/** Files of each round, newest round first; the current round is expanded. */
export function RoundsView({ rounds, currentRound, urls, timeZone, staff }: {
  rounds: ApprovalRound[];
  currentRound: number;
  urls: Record<string, string>;
  timeZone: string;
  staff: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {rounds.map((r) => {
        const assets = r.assets.map((a) => a.asset).filter((a): a is NonNullable<typeof a> => !!a);
        const current = r.round === currentRound;
        return (
          <Card key={r.id} className={cn(!current && "opacity-90")}>
            <CardHeader className="items-center">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2">
                  Round {r.round} {current && <Badge tone="gold">Current</Badge>}
                </CardTitle>
                <p className="mt-0.5 text-xs text-muted">
                  Submitted {formatInTz(r.submitted_at, timeZone, "datetime")}
                  {staff && r.submitter?.full_name ? ` by ${r.submitter.full_name}` : ""}
                </p>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {r.note && <p className="rounded-md bg-surface-2 px-3 py-2 text-[13px] whitespace-pre-wrap">{r.note}</p>}
              {assets.length === 0 ? (
                <p className="text-[13px] text-subtle">No files in this round — the linked content is under review.</p>
              ) : current ? (
                <ul className="flex flex-col gap-5">
                  {assets.map((a) => (
                    <li key={a.id} className="flex flex-col gap-2">
                      <AssetPreview kind={a.kind} url={urls[a.id] ?? null} title={a.title} mime={a.mime_type} />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium">{a.title}</p>
                          <p className="text-xs text-subtle">{a.file_name} · {formatBytes(Number(a.size_bytes))}{a.width && a.height ? ` · ${a.width} × ${a.height}` : ""}</p>
                        </div>
                        <DownloadAssetButton id={a.id} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {assets.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-[13px]">
                      {a.kind === "image" && urls[a.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={urls[a.id]} alt="" className="size-8 rounded-sm object-cover" />
                      ) : <KindIcon kind={a.kind} className="size-4 text-muted" />}
                      <span className="max-w-48 truncate">{a.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

const DECISION = {
  comment: { icon: MessageSquare, label: "commented", tone: "text-muted" },
  approved: { icon: CheckCircle2, label: "approved", tone: "text-success" },
  changes_requested: { icon: RotateCcw, label: "requested changes", tone: "text-warning" },
  rejected: { icon: XCircle, label: "rejected", tone: "text-danger" },
} as const;

/** Comments and decisions, oldest first, with round markers. */
export function HistoryView({ decisions, rounds, timeZone, staff, clientName, agencyName, currentUserId }: {
  decisions: ApprovalDecision[];
  rounds: ApprovalRound[];
  timeZone: string;
  staff: boolean;
  clientName: string;
  agencyName: string;
  currentUserId: string;
}) {
  type Entry = { at: string; key: string; node: React.ReactNode };
  const entries: Entry[] = [
    ...rounds.map((r) => ({
      at: r.submitted_at,
      key: `r-${r.id}`,
      node: (
        <div className="flex items-start gap-2.5">
          <Send className="mt-0.5 size-3.5 shrink-0 text-gold" aria-hidden />
          <p className="text-[13px]">
            <span className="font-medium">{staff ? (r.submitter?.full_name ?? "The team") : agencyName}</span>{" "}
            <span className="text-muted">{r.round === 1 ? "submitted the work for review" : `submitted revision ${r.round}`}</span>
            <span className="tabular block text-xs text-subtle">{formatInTz(r.submitted_at, timeZone, "datetime")}</span>
          </p>
        </div>
      ),
    })),
    ...decisions.map((d) => {
      const meta = DECISION[d.kind as keyof typeof DECISION] ?? DECISION.comment;
      const who = d.by_client
        ? (staff ? `${d.decider?.full_name ?? "Client"} (${clientName})` : d.decided_by === currentUserId ? "You" : clientName)
        : staff ? (d.decider?.full_name ?? "Team member") : agencyName;
      return {
        at: d.decided_at,
        key: `d-${d.id}`,
        node: (
          <div className={cn("flex items-start gap-2.5", d.internal_only && "rounded-md border border-dashed border-border-strong p-2")}>
            <meta.icon className={cn("mt-0.5 size-3.5 shrink-0", meta.tone)} aria-hidden />
            <div className="min-w-0 text-[13px]">
              <p>
                <span className="font-medium">{who}</span> <span className={meta.tone}>{meta.label}</span>
                {d.recorded_for_client && <span className="text-muted"> on behalf of {clientName}</span>}
                {d.internal_only && <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-subtle"><Lock className="size-3" /> Internal note</span>}
              </p>
              {d.comment && <p className="mt-1 break-words whitespace-pre-wrap text-foreground/90">{d.comment}</p>}
              <p className="tabular mt-0.5 text-xs text-subtle">Round {d.round} · {formatInTz(d.decided_at, timeZone, "datetime")}</p>
            </div>
          </div>
        ),
      };
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <ol className="flex flex-col gap-4">
      {entries.map((e) => <li key={e.key}>{e.node}</li>)}
    </ol>
  );
}
