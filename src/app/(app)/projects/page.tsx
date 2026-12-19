import type { Metadata } from "next";
import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { PriorityBadge, ProjectStatusBadge } from "@/components/shared/status";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox, SortHeader } from "@/components/shared/list-controls";
import { formatMoney } from "@/lib/money";
import { daysBetween, formatDate, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { listProjects, parseProjectListParams } from "@/features/projects/queries";
import { PRIORITIES, PROJECT_STATUSES, PROJECT_TYPES, projectTypeLabel } from "@/features/projects/schema";
import { NewProjectButton } from "@/features/projects/project-buttons";
import { ProgressBar } from "@/components/shared/progress-bar";

export const metadata: Metadata = { title: "Projects & Campaigns" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("projects.read");
  const params = parseProjectListParams(await searchParams);
  const [{ rows, total, pageSize }, options] = await Promise.all([listProjects(ctx, params), getQuickCreateOptions(ctx)]);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const canBudget = ctx.permissions.has("finance.read");
  const filterKeys = ["q", "kind", "status", "type", "priority", "client", "member"];
  const filtered = filterKeys.some((k) => (params as Record<string, unknown>)[k]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Operations"
        title="Projects & Campaigns"
        description="Every engagement for every client: scope, team, timeline and delivery."
        actions={ctx.permissions.has("projects.write") ? (
          <>
            <NewProjectButton options={options} defaults={{ kind: "campaign" }} label="New campaign" variant="secondary" />
            <NewProjectButton options={options} defaults={{ kind: "project" }} label="New project" />
          </>
        ) : null}
      />
      <FilterBar>
        <SearchBox placeholder="Search by name" className="sm:w-64" />
        <FilterSelect label="Kind" param="kind" allLabel="Projects & campaigns" options={[{ value: "project", label: "Projects" }, { value: "campaign", label: "Campaigns" }]} />
        <FilterSelect label="Status" param="status" allLabel="Any status" options={[{ value: "open", label: "Open (not done)" }, ...PROJECT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))]} />
        <FilterSelect label="Client" param="client" allLabel="All clients" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
        <FilterSelect label="Service type" param="type" allLabel="Any service" options={PROJECT_TYPES.map((t) => ({ value: t, label: t === "other" ? "Other / custom" : humanize(t) }))} />
        <FilterSelect label="Priority" param="priority" allLabel="Any priority" options={PRIORITIES.map((p) => ({ value: p, label: humanize(p) }))} />
        <FilterSelect label="Team member" param="member" allLabel="Anyone" options={[{ value: "me", label: "My projects" }, ...options.members.map((m) => ({ value: m.id, label: m.name }))]} />
        <ClearFilters params={filterKeys} />
      </FilterBar>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title={filtered ? "No projects match these filters" : "No projects yet"}
            description={filtered ? "Try a different search or clear the filters." : "Create a project or campaign for one of your clients."}
            action={!filtered && ctx.permissions.has("projects.write") ? <NewProjectButton options={options} /> : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH className="pl-5"><SortHeader label="Name" column="name" sort={params.sort} dir={params.dir} /></TH>
                  <TH><SortHeader label="Status" column="status" sort={params.sort} dir={params.dir} /></TH>
                  <TH className="hidden sm:table-cell"><SortHeader label="Priority" column="priority" sort={params.sort} dir={params.dir} /></TH>
                  <TH className="hidden lg:table-cell">Team</TH>
                  <TH className="hidden md:table-cell">Progress</TH>
                  <TH className="hidden md:table-cell"><SortHeader label="Due" column="end_date" sort={params.sort} dir={params.dir} /></TH>
                  {canBudget && <TH className="hidden pr-5 text-right xl:table-cell">Budget</TH>}
                </TR>
              </THead>
              <TBody>
                {rows.map((p) => {
                  const done = p.tasks.filter((t) => t.status === "completed").length;
                  const left = p.end_date ? daysBetween(today, p.end_date) : null;
                  const late = left !== null && left < 0 && !["completed", "cancelled"].includes(p.status);
                  const people = [...new Map(p.members.map((m) => [m.user_id, m.profile])).values()];
                  return (
                    <TR key={p.id} className="relative">
                      <TD className="max-w-80 pl-5">
                        <div className="flex items-center gap-2">
                          <Link href={`/projects/${p.id}`} className="truncate text-[13px] font-medium after:absolute after:inset-0 hover:text-gold">{p.name}</Link>
                          {p.kind === "campaign" && <Badge tone="gold">Campaign</Badge>}
                        </div>
                        <p className="truncate text-xs text-muted">{p.client?.name ?? "—"} · {projectTypeLabel(p.type, p.custom_type)}</p>
                      </TD>
                      <TD><ProjectStatusBadge status={p.status} /></TD>
                      <TD className="hidden sm:table-cell"><PriorityBadge priority={p.priority} /></TD>
                      <TD className="hidden lg:table-cell">
                        {people.length === 0 ? <span className="text-xs text-subtle">No team</span> : (
                          <div className="flex -space-x-1.5">
                            {people.slice(0, 4).map((m, i) => <Avatar key={i} name={m?.full_name} src={m?.avatar_url} size={22} className="ring-2 ring-surface" />)}
                            {people.length > 4 && <span className="ml-2.5 self-center text-xs text-muted">+{people.length - 4}</span>}
                          </div>
                        )}
                      </TD>
                      <TD className="hidden w-40 md:table-cell">
                        {p.tasks.length === 0 ? <span className="text-xs text-subtle">No tasks</span> : (
                          <div className="flex items-center gap-2">
                            <ProgressBar value={done} max={p.tasks.length} label={`${done} of ${p.tasks.length} tasks completed`} />
                            <span className="tabular text-xs text-muted">{done}/{p.tasks.length}</span>
                          </div>
                        )}
                      </TD>
                      <TD className={`tabular hidden text-[13px] md:table-cell ${late ? "text-danger" : "text-muted"}`}>
                        {formatDate(p.end_date)}{late && <span className="sr-only"> (overdue)</span>}
                      </TD>
                      {canBudget && <TD className="tabular hidden pr-5 text-right text-[13px] xl:table-cell">{p.budget ? formatMoney(p.budget, p.currency) : "—"}</TD>}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={params.page} pageSize={pageSize} total={total} />
          </>
        )}
      </Card>
    </div>
  );
}
