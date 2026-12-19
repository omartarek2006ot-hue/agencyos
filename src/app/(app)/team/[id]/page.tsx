import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, Briefcase, Building, CalendarDays, Clock, FolderKanban, ListTodo, Mail, Phone } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { AvailabilityBadge, ProjectStatusBadge } from "@/components/shared/status";
import { formatDate, formatInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { getTeamMember, memberProjects } from "@/features/team/queries";
import { LoadCell } from "@/features/team/load-cell";
import { AvailabilityButton, EditMemberButton } from "@/features/team/team-forms";
import { setMemberAvatar } from "@/features/team/actions";
import { ImageUpload } from "@/features/clients/logo-upload";
import { listTasks, parseTaskParams } from "@/features/tasks/queries";
import { TaskTable } from "@/features/tasks/task-table";
import { NewTaskButton } from "@/features/tasks/task-buttons";
import { projectTypeLabel } from "@/features/projects/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Team member" };
  const ctx = await requireContext("team.read");
  const m = await getTeamMember(ctx, id.toLowerCase());
  return { title: m?.profile?.full_name || "Team member" };
}

export default async function TeamMemberPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const id = rawId.toLowerCase();
  const ctx = await requireContext("team.read");
  const member = await getTeamMember(ctx, id);
  if (!member) notFound();

  const raw = await searchParams;
  const canTasks = ctx.permissions.has("tasks.read");
  const taskParams = parseTaskParams({ sort: raw.sort, dir: raw.dir, assignee: id, status: "open" });
  const [projects, tasks, options] = await Promise.all([
    memberProjects(ctx, id),
    canTasks ? listTasks(ctx, taskParams) : Promise.resolve(null),
    getQuickCreateOptions(ctx),
  ]);

  const self = id === ctx.user.id;
  const canManage = ctx.permissions.has("team.manage");
  const name = member.profile?.full_name || member.profile?.email || "Unknown";
  const capacity = Number(member.weekly_capacity_hours);
  const w = member.workload;
  const fields = {
    user_id: id,
    name,
    job_title: member.job_title,
    department: member.department,
    employment_type: member.employment_type,
    weekly_capacity_hours: capacity,
    availability: member.availability,
    availability_note: member.availability_note,
    available_from: member.available_from,
  };

  return (
    <div className="flex flex-col gap-5">
      <Link href="/team" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Team
      </Link>

      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <ImageUpload
            name={name}
            src={member.profile?.avatar_url ?? null}
            prefix={`${ctx.organization.id}/avatars/${id}/`}
            canEdit={self || canManage}
            rounded="rounded-full"
            label={self ? "Change your profile image" : `Change ${name}'s profile image`}
            onSave={setMemberAvatar.bind(null, id)}
          />
          <div className="min-w-0">
            <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">{member.job_title || "Team member"}</p>
            <h1 className="truncate text-xl font-semibold tracking-tight md:text-[22px]">{name}{self && <span className="ml-2 text-sm font-normal text-subtle">(you)</span>}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <AvailabilityBadge status={member.availability} />
              <span>{ROLE_LABELS[member.role]}</span>
              {member.department && <span>· {member.department}</span>}
              {member.status === "suspended" && <Badge tone="danger">Suspended</Badge>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(self || canManage) && <AvailabilityButton member={fields} self={self} />}
          {canManage && <EditMemberButton member={fields} />}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {canTasks && (
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Open tasks" value={String(w.openTasks)} icon={ListTodo} hint={w.overdue ? `${w.overdue} overdue` : "None overdue"} />
              <StatCard label="Active projects" value={String(w.activeProjects)} icon={FolderKanban} hint="As a team member" />
              <StatCard label="Weekly capacity" value={`${capacity}h`} icon={Clock} hint={humanize(member.employment_type)} />
            </div>
          )}

          {canTasks && tasks && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>Assigned tasks</CardTitle>
                  <CardDescription>Open work assigned to {self ? "you" : name}.</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {tasks.total > tasks.rows.length && (
                    <Link href={`/tasks?assignee=${id}&status=open`} className="text-[13px] text-muted hover:text-foreground">View all {tasks.total}</Link>
                  )}
                  {ctx.permissions.has("tasks.write") && member.status === "active" && (
                    <NewTaskButton options={options} defaults={{ assigneeId: id }} />
                  )}
                </div>
              </CardHeader>
              {tasks.rows.length === 0 ? (
                <EmptyState icon={ListTodo} title="No open tasks" description={`${self ? "You have" : `${name} has`} nothing assigned right now.`} />
              ) : (
                <TaskTable rows={tasks.rows} today={tasks.today} options={options} canWrite={ctx.permissions.has("tasks.write")}
                  canDelete={ctx.permissions.has("tasks.delete")} sort={{ sort: taskParams.sort, dir: taskParams.dir }} />
              )}
            </Card>
          )}

          {ctx.permissions.has("projects.read") && (
            <Card>
              <CardHeader className="flex-col gap-0">
                <CardTitle>Active projects &amp; campaigns</CardTitle>
                <CardDescription>Open work {self ? "you are" : `${name} is`} staffed on or leading.</CardDescription>
              </CardHeader>
              {projects.length === 0 ? (
                <EmptyState icon={FolderKanban} title="Not on any open projects" description="Add people to a project's team from the project's Edit dialog." />
              ) : (
                <Table>
                  <THead>
                    <TR className="hover:bg-transparent">
                      <TH className="pl-5">Name</TH>
                      <TH className="hidden md:table-cell">Client</TH>
                      <TH>Status</TH>
                      <TH className="hidden sm:table-cell">Ends</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {projects.map((p) => (
                      <TR key={p.id}>
                        <TD className="pl-5">
                          <Link href={`/projects/${p.id}`} className="font-medium hover:text-gold">{p.name}</Link>
                          <span className="block text-xs text-muted">
                            {p.kind === "campaign" ? "Campaign" : "Project"} · {projectTypeLabel(p.type, p.custom_type)}{p.lead && <span className="text-gold"> · Lead</span>}
                          </span>
                        </TD>
                        <TD className="hidden text-[13px] text-muted md:table-cell">{p.client?.name ?? "—"}</TD>
                        <TD><ProjectStatusBadge status={p.status} /></TD>
                        <TD className="tabular hidden text-[13px] text-muted sm:table-cell">{formatDate(p.end_date)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader><CardTitle>Contact &amp; role</CardTitle></CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3 text-[13px]">
                <Row icon={Mail} label="Email">
                  {member.profile?.email ? <a href={`mailto:${member.profile.email}`} className="break-all hover:text-gold">{member.profile.email}</a> : null}
                </Row>
                <Row icon={Phone} label="Phone">
                  {member.profile?.phone ? <a href={`tel:${member.profile.phone.replace(/[^\d+]/g, "")}`} className="hover:text-gold">{member.profile.phone}</a> : null}
                </Row>
                <Row icon={Briefcase} label="Job title">{member.job_title}</Row>
                <Row icon={Building} label="Department">{member.department}</Row>
                <Row icon={CalendarDays} label="Joined">{formatInTz(member.joined_at, ctx.organization.timezone, "date")}</Row>
              </dl>
              {self && <p className="mt-4 text-xs text-subtle">Change your name or phone in <Link href="/settings/profile" className="underline underline-offset-2 hover:text-foreground">your profile settings</Link>.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Availability</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-2 text-[13px]">
              <div className="flex items-center gap-2">
                <AvailabilityBadge status={member.availability} />
                {member.available_from && member.availability !== "available" && (
                  <span className="text-muted">until {formatDate(member.available_from)}</span>
                )}
              </div>
              {member.availability_note ? <p className="text-muted">{member.availability_note}</p> : <p className="text-subtle">No note.</p>}
            </CardContent>
          </Card>

          {canTasks && (
            <Card>
              <CardHeader className="flex-col gap-0">
                <CardTitle>Workload</CardTitle>
                <CardDescription>Estimated hours of open tasks due in the next 7 days (overdue included).</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <LoadCell w={w} capacity={capacity} />
                {(w.loadPct ?? 0) > 100 && (
                  <p className="flex items-center gap-1.5 text-xs text-danger"><AlertTriangle className="size-3.5" aria-hidden /> Over capacity — consider reassigning work.</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, children }: { icon: React.ElementType; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="mt-0.5 break-words">{children || <span className="text-subtle">—</span>}</dd>
      </div>
    </div>
  );
}
