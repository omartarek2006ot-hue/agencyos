import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { PriorityBadge, TaskStatusBadge } from "@/components/shared/status";
import { formatDate, formatInTz, isoDateInTz } from "@/lib/tz";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { getTask } from "@/features/tasks/queries";
import { getAttachments } from "@/features/clients/queries";
import { getComments } from "@/features/projects/queries";
import { EditTaskButton, TaskActions, TaskStatusSelect } from "@/features/tasks/task-buttons";
import { CommentThread } from "@/features/comments/comment-thread";
import { AttachmentsPanel } from "@/features/attachments/attachments-panel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Task" };
  const ctx = await requireContext("tasks.read");
  const task = await getTask(ctx, id);
  return { title: task?.title ?? "Task" };
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireContext("tasks.read");
  const task = await getTask(ctx, id);
  if (!task) notFound();
  const [options, comments, files] = await Promise.all([
    getQuickCreateOptions(ctx),
    getComments(ctx, { taskId: id }),
    getAttachments(ctx, { taskId: id }),
  ]);
  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const canWrite = ctx.permissions.has("tasks.write");
  const overdue = task.due_date && task.due_date < today && task.status !== "completed";
  const back = task.project ? { href: `/projects/${task.project.id}?tab=tasks`, label: task.project.name } : { href: "/tasks", label: "All tasks" };

  return (
    <div className="flex flex-col gap-5">
      <Link href={back.href} className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> {back.label}
      </Link>
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">Task</p>
          <h1 className="text-xl font-semibold tracking-tight break-words md:text-[22px]">{task.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!canWrite && <TaskStatusBadge status={task.status} />}
            <PriorityBadge priority={task.priority} />
            {overdue && <span className="text-xs font-medium text-danger">Overdue</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && <TaskStatusSelect id={task.id} status={task.status} title={task.title} className="h-8 w-36 text-[13px]" />}
          {canWrite && <EditTaskButton task={task} options={options} />}
          <TaskActions task={task} options={options} canWrite={false} canDelete={ctx.permissions.has("tasks.delete")} afterDelete={back.href} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Description</CardTitle></CardHeader>
            <CardContent>
              {task.description
                ? <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{task.description}</p>
                : <p className="text-[13px] text-subtle">No description.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Comments</CardTitle></CardHeader>
            <CardContent>
              <CommentThread
                target="task"
                targetId={task.id}
                comments={comments}
                currentUserId={ctx.user.id}
                canModerate={ctx.permissions.has("tasks.delete")}
                timeZone={tz}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Attachments</CardTitle></CardHeader>
            <CardContent>
              <AttachmentsPanel entity="task" entityId={task.id} organizationId={ctx.organization.id} items={files} canWrite={canWrite} timeZone={tz} />
            </CardContent>
          </Card>
        </div>
        <Card className="h-fit">
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardContent>
            <dl className="flex flex-col gap-3.5 text-[13px]">
              <Row label="Assignee">
                {task.assignee ? (
                  <Link href={`/team/${task.assignee.id}`} className="flex items-center gap-2 hover:text-gold">
                    <Avatar name={task.assignee.full_name} src={task.assignee.avatar_url} size={22} /> {task.assignee.full_name}
                  </Link>
                ) : <span className="text-subtle">Unassigned</span>}
              </Row>
              <Row label="Project">{task.project ? <Link className="hover:text-gold" href={`/projects/${task.project.id}`}>{task.project.name}</Link> : <span className="text-subtle">None</span>}</Row>
              <Row label="Client">{task.client ? (ctx.permissions.has("clients.read") ? <Link className="hover:text-gold" href={`/clients/${task.client.id}`}>{task.client.name}</Link> : task.client.name) : <span className="text-subtle">None</span>}</Row>
              <Row label="Start date"><span className="tabular">{formatDate(task.start_date)}</span></Row>
              <Row label="Deadline"><span className={`tabular ${overdue ? "text-danger" : ""}`}>{formatDate(task.due_date)}</span></Row>
              <Row label="Estimate">{task.estimated_hours != null ? `${task.estimated_hours} h` : <span className="text-subtle">—</span>}</Row>
              {task.completed_at && <Row label="Completed"><span className="tabular">{formatInTz(task.completed_at, tz, "datetime")}</span></Row>}
              <Row label="Created"><span className="tabular">{formatInTz(task.created_at, tz, "datetime")}{task.creator?.full_name ? ` by ${task.creator.full_name}` : ""}</span></Row>
              <Row label="Last updated"><span className="tabular">{formatInTz(task.updated_at, tz, "datetime")}</span></Row>
            </dl>
          </CardContent>
        </Card>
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
