import type { Metadata } from "next";
import Link from "next/link";
import { Clapperboard, MapPin } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { formatDate, isoDateInTz } from "@/lib/tz";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/empty-state";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { PRODUCTION_PAGE, getStudioOptions, listProduction, parseProductionParams } from "@/features/studio/queries";
import { PRODUCTION_KINDS, PRODUCTION_STAGES } from "@/features/studio/schema";
import { DeliverableStatusBadge } from "@/components/shared/status";
import { StageBadge } from "@/features/studio/badges";
import { NewProductionButton, ProductionActions, StageSelect } from "@/features/studio/production-form";
import { sessionLabel, toEditableProduction } from "@/features/studio/production-utils";

export const metadata: Metadata = { title: "Production Manager" };

const SHOWS = [
  { key: "upcoming", label: "In progress" },
  { key: "delivered", label: "Delivered" },
  { key: "all", label: "All" },
] as const;

function hrefWith(raw: SearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v) next.set(k, v);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  next.delete("page");
  const qs = next.toString();
  return qs ? `/studio/production?${qs}` : "/studio/production";
}

export default async function ProductionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("creative.read");
  const raw = await searchParams;
  const p = parseProductionParams(raw);
  const canWrite = ctx.permissions.has("creative.write");
  const tz = ctx.organization.timezone;
  const [options, { rows, total }] = await Promise.all([getStudioOptions(ctx), listProduction(ctx, p)]);
  const today = isoDateInTz(new Date(), tz);
  const filterKeys = ["q", "stage", "kind", "client", "lead"];
  const filtered = filterKeys.some((k) => (p as Record<string, unknown>)[k]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Creative Studio"
        title="Production Manager"
        description="Photo sessions, video shoots and editing: schedule, crew, stage and delivery."
        actions={canWrite ? <NewProductionButton options={options} /> : null}
      />
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <nav aria-label="Production views" className="inline-flex w-fit rounded-md border border-border bg-surface p-0.5">
          {SHOWS.map((s) => (
            <Link key={s.key} href={hrefWith(raw, { show: s.key === "upcoming" ? null : s.key })} aria-current={p.show === s.key ? "page" : undefined}
              className={cn("rounded px-3 py-1.5 text-[13px] font-medium", p.show === s.key ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}>
              {s.label}
            </Link>
          ))}
        </nav>
        <FilterBar>
          <SearchBox placeholder="Search title or location" className="sm:w-52" />
          <FilterSelect label="Type" param="kind" allLabel="All types" className="sm:w-36" options={PRODUCTION_KINDS.map((k) => ({ value: k, label: humanize(k) }))} />
          <FilterSelect label="Stage" param="stage" allLabel="Any stage" className="sm:w-36" options={PRODUCTION_STAGES.map((k) => ({ value: k, label: humanize(k) }))} />
          <FilterSelect label="Client" param="client" allLabel="All clients" className="sm:w-40" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
          <FilterSelect label="Lead" param="lead" allLabel="Any lead" className="sm:w-36"
            options={[{ value: "me", label: "Led by me" }, ...options.members.map((m) => ({ value: m.id, label: m.name }))]} />
          <ClearFilters params={filterKeys} />
        </FilterBar>
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={Clapperboard}
            title={filtered ? "No productions match these filters" : p.show === "delivered" ? "Nothing delivered yet" : "No productions scheduled"}
            description={filtered ? "Try a different search or clear the filters." : "Schedule a photo session, video shoot or editing job for a project."}
            action={!filtered && canWrite && p.show !== "delivered" ? <NewProductionButton options={options} /> : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH>Production</TH>
                  <TH>Session</TH>
                  <TH>Delivery</TH>
                  <TH>Lead & crew</TH>
                  <TH>Stage</TH>
                  {canWrite && <TH className="w-10"><span className="sr-only">Actions</span></TH>}
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const late = r.due_date && r.due_date < today && !["delivered", "cancelled"].includes(r.stage);
                  return (
                    <TR key={r.id}>
                      <TD className="min-w-56">
                        <Link href={`/studio/production/${r.id}`} className="font-medium hover:text-gold">{r.title}</Link>
                        <p className="text-xs text-muted">{humanize(r.kind)} · {r.project?.name} · {r.client?.name}</p>
                      </TD>
                      <TD className="whitespace-nowrap">
                        <span className="tabular">{sessionLabel(r, tz) ?? <span className="text-subtle">Not scheduled</span>}</span>
                        {r.location && <p className="flex items-center gap-1 text-xs text-muted"><MapPin className="size-3" aria-hidden />{r.location}</p>}
                      </TD>
                      <TD className="whitespace-nowrap">
                        {r.due_date ? <span className={cn("tabular", late && "text-danger")}>{formatDate(r.due_date)}{late ? " · late" : ""}</span> : <span className="text-subtle">—</span>}
                        {r.deliverable && <div className="mt-0.5 flex items-center gap-1 text-xs text-muted">{r.deliverable.title} <DeliverableStatusBadge status={r.deliverable.status} /></div>}
                      </TD>
                      <TD className="text-sm">
                        {r.lead?.full_name ?? <span className="text-subtle">No lead</span>}
                        {r.crew.length > 0 && <p className="text-xs text-muted">+{r.crew.length} crew</p>}
                      </TD>
                      <TD>{canWrite ? <StageSelect id={r.id} stage={r.stage} title={r.title} /> : <StageBadge stage={r.stage} />}</TD>
                      {canWrite && <TD><ProductionActions job={toEditableProduction(r, tz)} options={options} /></TD>}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={p.page} pageSize={PRODUCTION_PAGE} total={total} />
          </>
        )}
      </Card>
    </div>
  );
}
