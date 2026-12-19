import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, ListTodo, Receipt, Wallet } from "lucide-react";
import { requireContext, type SessionContext } from "@/lib/auth/context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { TabNav } from "@/components/shared/tab-nav";
import { ActivityFeed } from "@/components/shared/activity-feed";
import { InvoiceStatusBadge, PriorityBadge, ProjectStatusBadge } from "@/components/shared/status";
import { StatCard } from "@/components/shared/stat-card";
import { ProgressBar } from "@/components/shared/progress-bar";
import { formatMoney } from "@/lib/money";
import { daysBetween, formatDate, isoDateInTz } from "@/lib/tz";
import { one, type SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { getActivity, getAttachments } from "@/features/clients/queries";
import { getComments, getProject, getProjectFinancials, getProjectPlan } from "@/features/projects/queries";
import { projectTypeLabel } from "@/features/projects/schema";
import { ProjectActions } from "@/features/projects/project-buttons";
import { DeliverablesPanel, MilestonesPanel } from "@/features/projects/plan-panels";
import { projectTasks } from "@/features/tasks/queries";
import { TaskTable } from "@/features/tasks/task-table";
import { NewTaskButton } from "@/features/tasks/task-buttons";
import { CommentThread } from "@/features/comments/comment-thread";
import { AttachmentsPanel } from "@/features/attachments/attachments-panel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Project" };
  const ctx = await requireContext("projects.read");
  const project = await getProject(ctx, id);
  return { title: project?.name ?? "Project" };
}

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireContext("projects.read");
  const project = await getProject(ctx, id);
  if (!project) notFound();

  const canTasks = ctx.permissions.has("tasks.read");
  const canFinance = ctx.permissions.has("invoices.read");
  const [tasks, plan, comments, options] = await Promise.all([
    canTasks ? projectTasks(ctx, id) : Promise.resolve([]),
    getProjectPlan(ctx, id),
    getComments(ctx, { projectId: id }),
    getQuickCreateOptions(ctx),
  ]);
  const tabs = [
    { key: "overview", label: "Overview" },
    ...(canTasks ? [{ key: "tasks", label: "Tasks", count: tasks.length }] : []),
    { key: "deliverables", label: "Deliverables", count: plan.deliverables.length },
    { key: "files", label: "Files" },
    { key: "discussion", label: "Discussion", count: comments.length },
    ...(canFinance ? [{ key: "financials", label: "Financials" }] : []),
    { key: "activity", label: "Activity" },
  ];
  const requested = one(await searchParams, "tab") ?? "overview";
  const tab = tabs.some((t) => t.key === requested) ? requested : "overview";

  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const canWrite = ctx.permissions.has("projects.write");
  const noun = project.kind === "campaign" ? "Campaign" : "Project";
  const doneTasks = tasks.filter((t) => t.status === "completed").length;
  const overdueTasks = tasks.filter((t) => t.due_date && t.due_date < today && t.status !== "completed").length;
  const daysLeft = project.end_date ? daysBetween(today, project.end_date) : null;
  const open = !["completed", "cancelled"].includes(project.status);
  const taskOptions = { ...options, projects: options.projects.some((p) => p.id === project.id) ? options.projects : [{ id: project.id, name: project.name, client_id: project.client_id }, ...options.projects] };

  return (
    <div className="flex flex-col gap-5">
      <Link href="/projects" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> All projects
      </Link>
      <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">{noun} · {projectTypeLabel(project.type, project.custom_type)}</p>
          <h1 className="text-xl font-semibold tracking-tight break-words md:text-[22px]">{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <ProjectStatusBadge status={project.status} />
            <PriorityBadge priority={project.priority} />
            {project.client && (
              ctx.permissions.has("clients.read")
                ? <Link href={`/clients/${project.client.id}`} className="flex items-center gap-1.5 hover:text-foreground"><Avatar name={project.client.name} src={project.client.logo_url} size={18} className="rounded" /> {project.client.name}</Link>
                : <span>{project.client.name}</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ProjectActions project={project} options={options} canWrite={canWrite} canDelete={ctx.permissions.has("projects.delete")} />
        </div>
      </div>

      <TabNav tabs={tabs} active={tab} baseHref={`/projects/${project.id}`} label={`${noun} sections`} />

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
              {canTasks && (
                <StatCard label="Tasks completed" icon={ListTodo} value={tasks.length ? `${doneTasks}/${tasks.length}` : "0"}
                  hint={tasks.length ? <ProgressBar value={doneTasks} max={tasks.length} label="Task completion" className="mt-1" /> : "No tasks yet"} />
              )}
              {canTasks && <StatCard label="Overdue tasks" icon={ListTodo} value={String(overdueTasks)} tone={overdueTasks ? "danger" : "default"} />}
              <StatCard
                label={open ? "Time left" : "Ended"}
                icon={CalendarDays}
                value={daysLeft === null ? "—" : !open ? formatDate(project.end_date, "short") : daysLeft < 0 ? `${-daysLeft}d late` : `${daysLeft}d`}
                tone={open && daysLeft !== null && daysLeft < 0 ? "danger" : "default"}
                hint={project.end_date ? `Due ${formatDate(project.end_date)}` : "No end date"}
              />
            </div>
            <Card>
              <CardHeader><CardTitle>About this {noun.toLowerCase()}</CardTitle></CardHeader>
              <CardContent>
                {project.description
                  ? <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{project.description}</p>
                  : <p className="text-[13px] text-subtle">No description yet.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><div><CardTitle>Milestones</CardTitle></div></CardHeader>
              <CardContent><MilestonesPanel projectId={project.id} items={plan.milestones} canWrite={canWrite} today={today} /></CardContent>
            </Card>
          </div>
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader><CardTitle>Details</CardTitle></CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-3 text-[13px]">
                  <div><dt className="text-xs text-muted">Start</dt><dd className="tabular mt-0.5">{formatDate(project.start_date)}</dd></div>
                  <div><dt className="text-xs text-muted">End</dt><dd className="tabular mt-0.5">{formatDate(project.end_date)}</dd></div>
                  {ctx.permissions.has("finance.read") && (
                    <div className="col-span-2"><dt className="text-xs text-muted">Budget</dt><dd className="tabular mt-0.5">{project.budget ? formatMoney(project.budget, project.currency) : "Not set"}</dd></div>
                  )}
                  <div className="col-span-2">
                    <dt className="text-xs text-muted">Lead</dt>
                    <dd className="mt-1">
                      {project.owner ? <span className="flex items-center gap-2"><Avatar name={project.owner.full_name || project.owner.email} src={project.owner.avatar_url} size={22} /> {project.owner.full_name || project.owner.email}</span> : <span className="text-subtle">Unassigned</span>}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Team</CardTitle>
                  <CardDescription>{project.members.length} assigned</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                {project.members.length === 0 ? (
                  <p className="text-[13px] text-subtle">Nobody assigned yet.{canWrite ? " Use Edit to add the team." : ""}</p>
                ) : (
                  <ul className="flex flex-col gap-2.5">
                    {project.members.map((m) => {
                      const open = tasks.filter((t) => t.assignee?.id === m.user_id && t.status !== "completed").length;
                      return (
                        <li key={m.user_id} className="flex items-center gap-2.5">
                          <Avatar name={m.profile?.full_name || m.profile?.email} src={m.profile?.avatar_url} size={26} />
                          <Link href={`/team/${m.user_id}`} className="min-w-0 flex-1 truncate text-[13px] hover:text-gold">{m.profile?.full_name || m.profile?.email}</Link>
                          {canTasks && <Badge tone={open ? "info" : "neutral"}>{open} open</Badge>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {tab === "tasks" && canTasks && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Tasks</CardTitle>
              <CardDescription>{doneTasks} of {tasks.length} completed{overdueTasks ? ` · ${overdueTasks} overdue` : ""}</CardDescription>
            </div>
            {ctx.permissions.has("tasks.write") && <NewTaskButton options={taskOptions} defaults={{ projectId: project.id }} label="Add task" variant="secondary" />}
          </CardHeader>
          {tasks.length === 0 ? (
            <EmptyState compact icon={ListTodo} title="No tasks yet" description="Break the work down and assign it to the team." />
          ) : (
            <TaskTable rows={tasks} today={today} options={taskOptions} canWrite={ctx.permissions.has("tasks.write")} canDelete={ctx.permissions.has("tasks.delete")} showProject={false} />
          )}
        </Card>
      )}

      {tab === "deliverables" && (
        <Card>
          <CardHeader><div><CardTitle>Deliverables</CardTitle></div></CardHeader>
          <CardContent>
            <DeliverablesPanel projectId={project.id} items={plan.deliverables} canWrite={canWrite} members={options.members} today={today} />
          </CardContent>
        </Card>
      )}

      {tab === "files" && (
        <Card>
          <CardHeader><div><CardTitle>Files</CardTitle><CardDescription>Briefs, references, contracts and exports for this {noun.toLowerCase()}.</CardDescription></div></CardHeader>
          <CardContent>
            <AttachmentsPanel entity="project" entityId={project.id} organizationId={ctx.organization.id} items={await getAttachments(ctx, { projectId: project.id })} canWrite={canWrite} timeZone={tz} />
          </CardContent>
        </Card>
      )}

      {tab === "discussion" && (
        <Card>
          <CardHeader><div><CardTitle>Discussion</CardTitle><CardDescription>Internal comments. Clients never see these.</CardDescription></div></CardHeader>
          <CardContent>
            <CommentThread target="project" targetId={project.id} comments={comments} currentUserId={ctx.user.id} canModerate={ctx.permissions.has("projects.delete")} timeZone={tz} />
          </CardContent>
        </Card>
      )}

      {tab === "financials" && canFinance && <Financials ctx={ctx} projectId={project.id} budget={project.budget} currency={project.currency} isCampaign={project.kind === "campaign"} />}

      {tab === "activity" && (
        <Card>
          <CardHeader><div><CardTitle>Activity</CardTitle></div></CardHeader>
          <CardContent><ActivityFeed items={await getActivity(ctx, { projectId: project.id }, 100)} emptyDescription={`Changes to this ${noun.toLowerCase()} will appear here.`} /></CardContent>
        </Card>
      )}
    </div>
  );
}

async function Financials({ ctx, projectId, budget, currency, isCampaign }: { ctx: SessionContext; projectId: string; budget: string | null; currency: string; isCampaign: boolean }) {
  const fin = await getProjectFinancials(ctx, projectId);
  if (!fin) return null;
  const base = ctx.organization.base_currency;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0">
        {ctx.permissions.has("finance.read") && <StatCard label="Budget" icon={Wallet} value={budget ? formatMoney(budget, currency) : "Not set"} />}
        <StatCard label="Invoiced" icon={Receipt} value={formatMoney(fin.summary.invoiced_base, base)} hint={`${fin.summary.invoice_count} issued`} />
        <StatCard label="Collected" icon={Receipt} value={formatMoney(fin.summary.collected_base, base)} />
        <StatCard label="Outstanding" icon={Receipt} value={formatMoney(fin.summary.outstanding_base, base)} tone={Number(fin.summary.outstanding_base) > 0 ? "gold" : "default"} />
      </div>
      <p className="text-xs text-subtle">Agency billing for this engagement in {base}.{isCampaign && ctx.permissions.has("finance.read") ? <> Campaign revenue, costs and profitability are on its <Link href={`/finance/campaigns/${projectId}`} className="text-gold hover:underline">financial dashboard</Link>.</> : null}</p>
      <Card>
        <CardHeader><CardTitle>Invoices</CardTitle></CardHeader>
        {fin.invoices.length === 0 ? (
          <EmptyState compact icon={Receipt} title="No invoices linked to this project" />
        ) : (
          <Table>
            <THead><TR className="hover:bg-transparent"><TH className="pl-5">Invoice</TH><TH>Status</TH><TH className="hidden sm:table-cell">Due</TH><TH className="text-right">Total</TH><TH className="pr-5 text-right">Balance</TH></TR></THead>
            <TBody>
              {fin.invoices.map((i) => (
                <TR key={i.id}>
                  <TD className="pl-5 font-mono text-[13px]">{i.invoice_number}</TD>
                  <TD><InvoiceStatusBadge status={i.status} /></TD>
                  <TD className="tabular hidden text-[13px] text-muted sm:table-cell">{formatDate(i.due_date)}</TD>
                  <TD className="tabular text-right text-[13px]">{formatMoney(i.total, i.currency)}</TD>
                  <TD className="tabular pr-5 text-right text-[13px]">{i.status === "cancelled" ? "—" : formatMoney(i.balance_due, i.currency)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
