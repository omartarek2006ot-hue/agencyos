import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DeliverableStatusBadge } from "@/components/shared/status";
import { formatDate, formatInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { getApproval, signedUrls } from "@/features/studio/queries";
import { ApprovalStatusBadge, AudienceBadge, ContentStatusBadge, PlatformBadge } from "@/features/studio/badges";
import { DecisionPanel, ResubmitButton, WithdrawButton } from "@/features/studio/approval-forms";
import { HistoryView, RoundsView } from "@/features/studio/approval-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Approval" };
  const ctx = await requireContext("creative.read");
  const data = await getApproval(id, ctx.organization.id);
  return { title: data?.request.title ?? "Approval" };
}

export default async function ApprovalDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireContext("creative.read");
  const data = await getApproval(id, ctx.organization.id);
  if (!data) notFound();
  const { request: r, rounds, decisions } = data;
  const tz = ctx.organization.timezone;
  const canWrite = ctx.permissions.has("creative.write");
  const canReview = ctx.permissions.has("approvals.review");
  const current = rounds.find((x) => x.round === r.current_round);
  const ownRound = current?.submitted_by === ctx.user.id;
  const open = r.status === "pending" || r.status === "changes_requested";
  const assets = rounds.flatMap((x) => x.assets.map((a) => a.asset)).filter((a): a is NonNullable<typeof a> => !!a);
  const unique = [...new Map(assets.map((a) => [a.id, a])).values()];
  const urls = await signedUrls(unique.map((a) => ({ id: a.id, storage_path: a.storage_path })));

  return (
    <div className="flex flex-col gap-5">
      <Link href="/studio/approvals" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Approvals
      </Link>
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">Approval · round {r.current_round}</p>
          <h1 className="text-xl font-semibold tracking-tight break-words md:text-[22px]">{r.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ApprovalStatusBadge status={r.status} />
            <AudienceBadge audience={r.audience} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && r.status === "changes_requested" && <ResubmitButton requestId={r.id} clientId={r.client_id} hasContent={!!r.content_item_id} />}
          {canWrite && open && <WithdrawButton requestId={r.id} />}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {r.description && (
            <Card>
              <CardHeader><CardTitle>What to review</CardTitle></CardHeader>
              <CardContent><p className="text-[13px] whitespace-pre-wrap">{r.description}</p></CardContent>
            </Card>
          )}
          {r.content && (
            <Card>
              <CardHeader className="items-center">
                <CardTitle>Content: {r.content.title}</CardTitle>
                <ContentStatusBadge status={r.content.status} />
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-[13px]">
                <p className="flex flex-wrap items-center gap-2"><PlatformBadge platform={r.content.platform} /> Publishes {formatDate(r.content.publish_date, "weekday")}</p>
                {r.content.caption ? <p className="rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap">{r.content.caption}</p> : <p className="text-subtle">No caption yet.</p>}
              </CardContent>
            </Card>
          )}
          <RoundsView rounds={rounds} currentRound={r.current_round} urls={urls} timeZone={tz} staff />
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3.5 text-[13px]">
                <Row label="Client"><Link className="hover:text-gold" href={`/clients/${r.client_id}`}>{r.client?.name}</Link></Row>
                <Row label="Project"><Link className="hover:text-gold" href={`/projects/${r.project_id}`}>{r.project?.name}</Link></Row>
                {r.deliverable && <Row label="Deliverable"><span className="flex flex-wrap items-center gap-1.5">{r.deliverable.title} <DeliverableStatusBadge status={r.deliverable.status} /></span></Row>}
                <Row label="Review by"><span className="tabular">{formatDate(r.due_date)}</span></Row>
                <Row label="Submitted"><span className="tabular">{formatInTz(r.created_at, tz, "datetime")}{r.submitter?.full_name ? ` by ${r.submitter.full_name}` : ""}</span></Row>
                {r.decided_at && <Row label={humanize(r.status)}><span className="tabular">{formatInTz(r.decided_at, tz, "datetime")}</span></Row>}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Discussion & decisions</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-5">
              <HistoryView decisions={decisions} rounds={rounds} timeZone={tz} staff clientName={r.client?.name ?? "Client"} agencyName={ctx.organization.name} currentUserId={ctx.user.id} />
              {r.status !== "withdrawn" && (
                <div className="border-t border-border pt-4">
                  {r.status === "pending" && canReview && ownRound && (
                    <p className="mb-3 text-xs text-muted">You submitted this round, so another approver has to decide it. You can still comment.</p>
                  )}
                  {r.status === "pending" && !canReview && (
                    <p className="mb-3 text-xs text-muted">{r.audience === "client" ? "Waiting for the client." : "Waiting for an approver."} You can comment.</p>
                  )}
                  <DecisionPanel requestId={r.id} canDecide={r.status === "pending" && canReview && !ownRound}
                    canInternal isClient={false} recordForClient={r.audience === "client"} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-start gap-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
