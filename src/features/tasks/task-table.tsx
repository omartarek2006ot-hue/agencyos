import Link from "next/link";
import { MessageSquare, Paperclip } from "lucide-react";
import { Avatar } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PriorityBadge, TaskStatusBadge } from "@/components/shared/status";
import { SortHeader } from "@/components/shared/list-controls";
import { formatDate } from "@/lib/tz";
import { cn } from "@/lib/utils";
import type { TaskRow } from "./queries";
import { TaskActions, TaskStatusSelect } from "./task-buttons";
import type { TaskFormOptions } from "./task-form";

export function TaskTable({
  rows,
  today,
  options,
  canWrite,
  canDelete,
  sort,
  showProject = true,
}: {
  rows: TaskRow[];
  today: string;
  options: TaskFormOptions;
  canWrite: boolean;
  canDelete: boolean;
  sort?: { sort: string; dir: "asc" | "desc" };
  showProject?: boolean;
}) {
  const head = (label: string, column: string) => (sort ? <SortHeader label={label} column={column} sort={sort.sort} dir={sort.dir} /> : label);
  return (
    <Table>
      <THead>
        <TR className="hover:bg-transparent">
          <TH className="pl-5">{head("Task", "title")}</TH>
          <TH>{head("Status", "status")}</TH>
          <TH className="hidden sm:table-cell">{head("Priority", "priority")}</TH>
          <TH className="hidden md:table-cell">Assignee</TH>
          <TH>{head("Deadline", "due_date")}</TH>
          <TH className="w-10 pr-5"><span className="sr-only">Actions</span></TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((t) => {
          const overdue = t.due_date && t.due_date < today && t.status !== "completed";
          const comments = t.comments?.[0]?.count ?? 0;
          const files = t.attachments?.[0]?.count ?? 0;
          return (
            <TR key={t.id}>
              <TD className="max-w-96 pl-5">
                <Link href={`/tasks/${t.id}`} className={cn("block truncate text-[13px] font-medium hover:text-gold", t.status === "completed" && "text-muted line-through decoration-subtle")}>
                  {t.title}
                </Link>
                <p className="flex items-center gap-2 truncate text-xs text-muted">
                  {showProject && <span className="truncate">{t.project?.name ?? t.client?.name ?? "No project"}</span>}
                  {comments > 0 && <span className="inline-flex items-center gap-0.5" title={`${comments} comments`}><MessageSquare className="size-3" aria-hidden />{comments}<span className="sr-only"> comments</span></span>}
                  {files > 0 && <span className="inline-flex items-center gap-0.5" title={`${files} files`}><Paperclip className="size-3" aria-hidden />{files}<span className="sr-only"> files</span></span>}
                </p>
              </TD>
              <TD>{canWrite ? <TaskStatusSelect id={t.id} status={t.status} title={t.title} /> : <TaskStatusBadge status={t.status} />}</TD>
              <TD className="hidden sm:table-cell"><PriorityBadge priority={t.priority} /></TD>
              <TD className="hidden md:table-cell">
                {t.assignee ? (
                  <span className="flex items-center gap-2 text-[13px]"><Avatar name={t.assignee.full_name} src={t.assignee.avatar_url} size={22} /><span className="truncate">{t.assignee.full_name}</span></span>
                ) : <span className="text-xs text-subtle">Unassigned</span>}
              </TD>
              <TD className={cn("tabular text-[13px]", overdue ? "text-danger" : "text-muted")}>
                {formatDate(t.due_date, "short")}{overdue && <span className="sr-only"> (overdue)</span>}
              </TD>
              <TD className="pr-5">
                <TaskActions
                  task={t}
                  options={options}
                  canWrite={canWrite}
                  canDelete={canDelete}
                />
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
