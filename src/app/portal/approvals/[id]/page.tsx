import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/tz";
import { createClient } from "@/lib/supabase/server";
import { requirePortal } from "@/features/portal/queries";
import { getApproval, signedUrls } from "@/features/studio/queries";
import { ApprovalStatusBadge, PlatformBadge } from "@/features/studio/badges";
import { DecisionPanel } from "@/features/studio/approval-forms";
import { HistoryView, RoundsView } from "@/features/studio/approval-view";

export const metadata: Metadata = { title: "Review" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_COPY: Record<string, string> = {
  pending: "Please review the files below and approve them or request changes.",
  changes_requested: "Thanks — the team is working on your changes. You'll be notified here when the next round is ready.",
  approved: "You approved this work.",
  rejected: "This work was rejected.",
};

export default async function PortalApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const { ctx, summary } = await requirePortal();
  const data = await getApproval(id, ctx.organization.id, { withNames: false });
  if (!data || data.request.status === "withdrawn") notFound();
  const { request: r, rounds, decisions } = data;
  // Clients read the linked post and project through client-safe portal data.
  const supabase = await createClient();
  const { data: linked } = r.content_item_id ? await supabase.rpc("portal_request_content", { p_request: r.id }) : { data: null };
  r.content = (linked as typeof r.content[] | null)?.[0] ?? null;
  const projectName = summary.projects.find((p) => p.id === r.project_id)?.name ?? "Project";
  const tz = ctx.organization.timezone;
  const assets = rounds.flatMap((x) => x.assets.map((a) => a.asset)).filter((a): a is NonNullable<typeof a> => !!a);
  const unique = [...new Map(assets.map((a) => [a.id, a])).values()];
  const urls = await signedUrls(unique.map((a) => ({ id: a.id, storage_path: a.storage_path })));

  return (
    <div className="flex flex-col gap-5">
      <Link href="/portal/approvals" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Approvals
      </Link>
      <div className="flex flex-col gap-2 border-b border-border pb-5">
        <p className="text-[11px] font-medium tracking-[0.14em] text-gold uppercase">{projectName} · round {r.current_round}</p>
        <h1 className="text-xl font-semibold tracking-tight break-words">{r.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ApprovalStatusBadge status={r.status} />
          {r.due_date && <span className="tabular text-xs text-muted">Review by {formatDate(r.due_date)}</span>}
        </div>
        <p className="text-sm text-muted">{STATUS_COPY[r.status]}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {r.description && (
            <Card>
              <CardHeader><CardTitle>About this review</CardTitle></CardHeader>
              <CardContent><p className="text-[13px] whitespace-pre-wrap">{r.description}</p></CardContent>
            </Card>
          )}
          {r.content && (
            <Card>
              <CardHeader><CardTitle>Post: {r.content.title}</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-2 text-[13px]">
                <p className="flex flex-wrap items-center gap-2"><PlatformBadge platform={r.content.platform} /> Planned for {formatDate(r.content.publish_date, "weekday")}</p>
                {r.content.caption ? <p className="rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap">{r.content.caption}</p> : <p className="text-subtle">No caption yet.</p>}
              </CardContent>
            </Card>
          )}
          <RoundsView rounds={rounds} currentRound={r.current_round} urls={urls} timeZone={tz} staff={false} />
        </div>
        <Card className="h-fit">
          <CardHeader><CardTitle>Your response</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-5">
            <HistoryView decisions={decisions} rounds={rounds} timeZone={tz} staff={false} clientName={summary.client.name}
              agencyName={ctx.organization.name} currentUserId={ctx.user.id} />
            <div className="border-t border-border pt-4">
              <DecisionPanel requestId={r.id} canDecide={r.status === "pending"} canInternal={false} isClient recordForClient={false} />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
