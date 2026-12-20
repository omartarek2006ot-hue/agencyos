import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Users } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { ROLE_LABELS, ROLES } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { AvailabilityBadge } from "@/components/shared/status";
import { ClearFilters, FilterBar, FilterSelect, SearchBox, SortHeader } from "@/components/shared/list-controls";
import { formatDate } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { EMPLOYMENT_TYPES } from "@/features/settings/schema";
import { AVAILABILITY, AVAILABILITY_LABELS } from "@/features/team/schema";
import { listTeam, parseTeamParams, teamDepartments } from "@/features/team/queries";
import { LoadCell } from "@/features/team/load-cell";
import { AskAiLink } from "@/features/ai/ask-ai-link";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("team.read");
  const p = parseTeamParams(await searchParams);
  const [{ rows }, departments] = await Promise.all([listTeam(ctx, p), teamDepartments(ctx)]);
  const filterKeys = ["q", "department", "role", "availability", "type", "suspended"];
  const filtered = Boolean(p.q || p.department || p.role || p.availability || p.type || p.suspended);
  const showWork = ctx.permissions.has("tasks.read");
  const available = rows.filter((m) => m.status === "active" && m.availability === "available").length;
  const overloaded = rows.filter((m) => (m.workload.loadPct ?? 0) > 100).length;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Operations"
        title="Team"
        description="Who is on the team, what they are working on and who has room for more."
        actions={<>
          {ctx.permissions.has("users.manage") && (
            <Link href="/settings/users" className="text-[13px] text-muted underline-offset-4 hover:text-foreground hover:underline">Add people in Users &amp; Permissions</Link>
          )}
          <AskAiLink ctx={ctx} question="Summarize the team's workload: who is over capacity, who has room, and which overdue tasks need attention." />
        </>}
      />
      <FilterBar>
        <SearchBox placeholder="Search people" className="sm:w-56" />
        <FilterSelect label="Department" param="department" allLabel="All departments" className="sm:w-44" options={departments.map((d) => ({ value: d, label: d }))} />
        <FilterSelect label="Role" param="role" allLabel="All roles" className="sm:w-48"
          options={ROLES.filter((r) => r !== "client").map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
        <FilterSelect label="Availability" param="availability" allLabel="Any availability" className="sm:w-44"
          options={AVAILABILITY.map((a) => ({ value: a, label: AVAILABILITY_LABELS[a] }))} />
        <FilterSelect label="Employment type" param="type" allLabel="All types" className="sm:w-36"
          options={EMPLOYMENT_TYPES.map((t) => ({ value: t, label: humanize(t) }))} />
        <FilterSelect label="Show" param="suspended" allLabel="Active people" className="sm:w-40" options={[{ value: "1", label: "Include suspended" }]} />
        <ClearFilters params={filterKeys} />
      </FilterBar>

      {rows.length > 0 && (
        <p className="text-xs text-subtle">
          {rows.length} {rows.length === 1 ? "person" : "people"} · {available} available
          {showWork && overloaded > 0 && <> · <span className="text-danger">{overloaded} over capacity this week</span></>}
        </p>
      )}

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={Users}
            title={filtered ? "Nobody matches these filters" : "No team members yet"}
            description={filtered ? "Try a different search or clear the filters." : "Invite people from Users & Permissions to build your team."}
          />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5"><SortHeader label="Name" column="name" sort={p.sort} dir={p.dir} /></TH>
                <TH className="hidden md:table-cell">Role</TH>
                <TH className="hidden lg:table-cell">Department</TH>
                <TH>Availability</TH>
                {showWork && <TH className="text-right"><SortHeader label="Open tasks" column="tasks" sort={p.sort} dir={p.dir} /></TH>}
                {showWork && <TH className="hidden w-52 sm:table-cell"><SortHeader label="Next 7 days" column="workload" sort={p.sort} dir={p.dir} /></TH>}
              </TR>
            </THead>
            <TBody>
              {rows.map((m) => {
                const name = m.profile?.full_name || m.profile?.email || "Unknown";
                return (
                  <TR key={m.id}>
                    <TD className="pl-5">
                      <Link href={`/team/${m.user_id}`} className="flex min-w-0 items-center gap-3 hover:text-gold">
                        <Avatar name={name} src={m.profile?.avatar_url} size={32} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{name}{m.user_id === ctx.user.id && <span className="ml-1.5 text-xs font-normal text-subtle">(you)</span>}</span>
                          <span className="block truncate text-xs text-muted">{m.job_title || m.profile?.email}</span>
                        </span>
                      </Link>
                    </TD>
                    <TD className="hidden md:table-cell">
                      <span className="text-[13px] text-muted">{ROLE_LABELS[m.role]}</span>
                      {m.status === "suspended" && <Badge tone="danger" className="ml-2">Suspended</Badge>}
                    </TD>
                    <TD className="hidden text-[13px] text-muted lg:table-cell">{m.department || "—"}</TD>
                    <TD>
                      <AvailabilityBadge status={m.availability} />
                      {m.available_from && m.availability !== "available" && (
                        <span className="mt-0.5 block text-[11px] text-subtle">until {formatDate(m.available_from, "short")}</span>
                      )}
                    </TD>
                    {showWork && (
                      <TD className="tabular text-right text-[13px]">
                        {m.workload.openTasks}
                        {m.workload.overdue > 0 && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-danger" title={`${m.workload.overdue} overdue`}>
                            <AlertTriangle className="size-3" aria-hidden />{m.workload.overdue}<span className="sr-only"> overdue</span>
                          </span>
                        )}
                      </TD>
                    )}
                    {showWork && <TD className="hidden sm:table-cell"><LoadCell w={m.workload} capacity={Number(m.weekly_capacity_hours)} /></TD>}
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
      {showWork && rows.length > 0 && (
        <p className="text-xs text-subtle">
          Next 7 days = estimated hours of open tasks due within a week (overdue included), against each person&apos;s weekly capacity.
        </p>
      )}
    </div>
  );
}
