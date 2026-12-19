import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Images } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DeliverableStatusBadge } from "@/components/shared/status";
import { formatDate, formatInTz, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { getProduction, getStudioOptions } from "@/features/studio/queries";
import { StageBadge } from "@/features/studio/badges";
import { CrewPanel, EditProductionButton, ProductionActions, StageSelect } from "@/features/studio/production-form";
import { sessionLabel, toEditableProduction } from "@/features/studio/production-utils";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Production" };
  const ctx = await requireContext("creative.read");
  const job = await getProduction(ctx, id);
  return { title: job?.title ?? "Production" };
}

export default async function ProductionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireContext("creative.read");
  const job = await getProduction(ctx, id);
  if (!job) notFound();
  const options = await getStudioOptions(ctx);
  const tz = ctx.organization.timezone;
  const canWrite = ctx.permissions.has("creative.write");
  const editable = toEditableProduction(job, tz);
  const today = isoDateInTz(new Date(), tz);
  const late = job.due_date && job.due_date < today && !["delivered", "cancelled"].includes(job.stage);
  const crew = job.crew.map((c) => ({ user_id: c.user_id, role_label: c.role_label, name: c.profile?.full_name ?? "Team member" }));

  return (
    <div className="flex flex-col gap-5">
      <Link href="/studio/production" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Production Manager
      </Link>
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">{humanize(job.kind)}</p>
          <h1 className="text-xl font-semibold tracking-tight break-words md:text-[22px]">{job.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!canWrite && <StageBadge stage={job.stage} />}
            {late && <span className="text-xs font-medium text-danger">Delivery overdue</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && <StageSelect id={job.id} stage={job.stage} title={job.title} />}
          {canWrite && <EditProductionButton job={editable} options={options} />}
          {canWrite && <ProductionActions job={editable} options={options} afterDelete="/studio/production" />}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
            <CardContent>
              {job.notes
                ? <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{job.notes}</p>
                : <p className="text-[13px] text-subtle">No notes. Add a shot list, call sheet or equipment list.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Files</CardTitle>
              <Button asChild size="sm" variant="secondary">
                <Link href={`/studio/media?client=${job.client_id}&project=${job.project_id}`}><Images /> Open in Media Library</Link>
              </Button>
            </CardHeader>
            <CardContent>
              <p className="text-[13px] text-muted">
                Upload selects and finals to the Media Library under {job.project?.name}, then send them for approval from there.
              </p>
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3.5 text-[13px]">
                <Row label="Session"><span className="tabular">{sessionLabel(job, tz) ?? <span className="text-subtle">Not scheduled</span>}</span></Row>
                <Row label="Location">{job.location ?? <span className="text-subtle">—</span>}</Row>
                <Row label="Delivery due"><span className={`tabular ${late ? "text-danger" : ""}`}>{formatDate(job.due_date)}</span></Row>
                {job.delivered_at && <Row label="Delivered"><span className="tabular">{formatInTz(job.delivered_at, tz, "datetime")}</span></Row>}
                <Row label="Project"><Link className="hover:text-gold" href={`/projects/${job.project_id}`}>{job.project?.name}</Link></Row>
                <Row label="Client"><Link className="hover:text-gold" href={`/clients/${job.client_id}`}>{job.client?.name}</Link></Row>
                <Row label="Deliverable">
                  {job.deliverable ? <span className="flex flex-wrap items-center gap-1.5">{job.deliverable.title} <DeliverableStatusBadge status={job.deliverable.status} /></span> : <span className="text-subtle">None</span>}
                </Row>
                <Row label="Lead">{job.lead?.full_name ?? <span className="text-subtle">No lead</span>}</Row>
                <Row label="Created"><span className="tabular">{formatInTz(job.created_at, tz, "datetime")}{job.creator?.full_name ? ` by ${job.creator.full_name}` : ""}</span></Row>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Crew</CardTitle></CardHeader>
            <CardContent>
              <CrewPanel jobId={job.id} crew={crew} members={options.members} canWrite={canWrite} />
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
