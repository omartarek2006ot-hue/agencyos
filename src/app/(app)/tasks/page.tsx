import type { Metadata } from "next";
import Link from "next/link";
import { addMonths, format, parseISO } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Columns3, List, ListTodo } from "lucide-react";
import { requireContext, type SessionContext } from "@/lib/auth/context";
import { isoDateInTz } from "@/lib/tz";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { humanize, cn } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { BOARD_LIMIT, boardTasks, calendarTasks, listTasks, parseTaskParams, type TaskParams } from "@/features/tasks/queries";
import { TASK_STATUSES, taskStatusLabel } from "@/features/tasks/schema";
import { PRIORITIES } from "@/features/projects/schema";
import { TaskTable } from "@/features/tasks/task-table";
import { TaskBoard } from "@/features/tasks/task-board";
import { NewTaskButton } from "@/features/tasks/task-buttons";
import { MonthGrid } from "@/features/calendar/month-grid";
import { rangeFor, type CalItem } from "@/features/calendar/calendar-utils";

export const metadata: Metadata = { title: "Tasks" };

const VIEWS = [
  { key: "list", label: "List", icon: List },
  { key: "board", label: "Board", icon: Columns3 },
  { key: "calendar", label: "Calendar", icon: CalendarDays },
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
  return qs ? `/tasks?${qs}` : "/tasks";
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("tasks.read");
  const raw = await searchParams;
  const p = parseTaskParams(raw);
  const options = await getQuickCreateOptions(ctx);
  const canWrite = ctx.permissions.has("tasks.write");
  const canDelete = ctx.permissions.has("tasks.delete");
  const filterKeys = ["q", "status", "priority", "assignee", "project", "client", "due"];
  const filtered = filterKeys.some((k) => (p as Record<string, unknown>)[k]);
  const view: ViewProps = { ctx, p, options, canWrite, canDelete, filtered };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Operations"
        title="Tasks"
        description="Everything the team is working on, by status, deadline and owner."
        actions={canWrite ? <NewTaskButton options={options} /> : null}
      />

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <nav aria-label="Task views" className="inline-flex w-fit rounded-md border border-border bg-surface p-0.5">
          {VIEWS.map((v) => {
            const active = p.view === v.key;
            return (
              <Link
                key={v.key}
                href={hrefWith(raw, { view: v.key === "list" ? null : v.key })}
                aria-current={active ? "page" : undefined}
                className={cn("inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium", active ? "bg-surface-3 text-foreground" : "text-muted hover:text-foreground")}
              >
                <v.icon className="size-3.5" aria-hidden /> {v.label}
              </Link>
            );
          })}
        </nav>
        <FilterBar>
          <SearchBox placeholder="Search tasks" className="sm:w-56" />
          {p.view !== "board" && (
            <FilterSelect label="Status" param="status" allLabel="Any status" className="sm:w-36"
              options={[{ value: "open", label: "Open (not completed)" }, ...TASK_STATUSES.map((s) => ({ value: s, label: taskStatusLabel(s) }))]} />
          )}
          <FilterSelect label="Assignee" param="assignee" allLabel="Anyone" className="sm:w-40"
            options={[{ value: "me", label: "Assigned to me" }, { value: "none", label: "Unassigned" }, ...options.members.map((m) => ({ value: m.id, label: m.name }))]} />
          <FilterSelect label="Project" param="project" allLabel="All projects" className="sm:w-44" options={options.projects.map((x) => ({ value: x.id, label: x.name }))} />
          <FilterSelect label="Client" param="client" allLabel="All clients" className="sm:w-40" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
          <FilterSelect label="Priority" param="priority" allLabel="Any priority" className="sm:w-32" options={PRIORITIES.map((x) => ({ value: x, label: humanize(x) }))} />
          {p.view === "list" && (
            <FilterSelect label="Deadline" param="due" allLabel="Any deadline" className="sm:w-36"
              options={[{ value: "overdue", label: "Overdue" }, { value: "today", label: "Due today" }, { value: "week", label: "Next 7 days" }, { value: "none", label: "No deadline" }]} />
          )}
          <ClearFilters params={filterKeys} />
        </FilterBar>
      </div>

      {p.view === "list" && <ListView {...view} />}
      {p.view === "board" && <BoardView {...view} />}
      {p.view === "calendar" && <CalendarView {...view} raw={raw} />}
    </div>
  );

}

type ViewProps = {
  ctx: SessionContext;
  p: TaskParams;
  options: Awaited<ReturnType<typeof getQuickCreateOptions>>;
  canWrite: boolean;
  canDelete: boolean;
  filtered: boolean;
};

async function ListView({ ctx, p, options, canWrite, canDelete, filtered }: ViewProps) {
  const { rows, total, pageSize, today } = await listTasks(ctx, p);
  return (
    <Card>
      {rows.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title={filtered ? "No tasks match these filters" : "No tasks yet"}
          description={filtered ? "Try a different search or clear the filters." : "Create a task and assign it to someone on the team."}
          action={!filtered && canWrite ? <NewTaskButton options={options} /> : undefined}
        />
      ) : (
        <>
          <TaskTable rows={rows} today={today} options={options} canWrite={canWrite} canDelete={canDelete} sort={{ sort: p.sort, dir: p.dir }} />
          <Pagination page={p.page} pageSize={pageSize} total={total} />
        </>
      )}
    </Card>
  );
}

async function BoardView({ ctx, p, options, canWrite }: ViewProps) {
  const { rows, total, today } = await boardTasks(ctx, p);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-subtle">
        {canWrite ? "Drag a card by its handle to change its status. " : ""}Completed shows the last 30 days.
        {total > BOARD_LIMIT && ` Showing the first ${BOARD_LIMIT} of ${total} tasks; use the filters to narrow the board.`}
      </p>
      <TaskBoard tasks={rows} today={today} canWrite={canWrite} options={options} />
    </div>
  );
}

async function CalendarView({ ctx, p, raw }: ViewProps & { raw: SearchParams }) {
  const anchor = p.month ? `${p.month}-01` : isoDateInTz(new Date(), ctx.organization.timezone);
  const { from, to } = rangeFor("month", anchor);
  const { rows, today } = await calendarTasks(ctx, p, from, to);
  const items: CalItem[] = rows.map((t) => ({
    id: t.id,
    date: t.due_date as string,
    startMin: null,
    endMin: null,
    title: t.title,
    subtitle: t.project?.name ?? t.client?.name,
    href: `/tasks/${t.id}`,
    kind: "task",
    tone: t.status === "completed" ? "success" : t.status === "blocked" ? "danger" : (t.due_date as string) < today ? "danger" : t.priority === "urgent" ? "warning" : "gold",
    done: t.status === "completed",
  }));
  const month = parseISO(anchor);
  const nav = (d: Date) => hrefWith(raw, { month: format(d, "yyyy-MM") });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">{format(month, "MMMM yyyy")}</h2>
        <div className="flex items-center gap-1">
          <Button asChild size="icon-sm" variant="secondary"><Link href={nav(addMonths(month, -1))} aria-label="Previous month"><ChevronLeft /></Link></Button>
          <Button asChild size="sm" variant="secondary"><Link href={hrefWith(raw, { month: null })}>Today</Link></Button>
          <Button asChild size="icon-sm" variant="secondary"><Link href={nav(addMonths(month, 1))} aria-label="Next month"><ChevronRight /></Link></Button>
        </div>
      </div>
      <MonthGrid anchor={anchor} today={today} items={items} dayHref={(day) => `/calendar?view=day&date=${day}`} maxPerDay={4} />
      <p className="border-t border-border px-4 py-2.5 text-xs text-subtle">Tasks are shown on their deadline. {rows.length} task{rows.length === 1 ? "" : "s"} this month.</p>
    </Card>
  );
}

