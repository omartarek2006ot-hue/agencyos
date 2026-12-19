"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent, type Announcements, type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { CalendarDays, GripVertical, MessageSquare, Paperclip } from "lucide-react";
import { Avatar } from "@/components/ui/misc";
import { PriorityBadge } from "@/components/shared/status";
import { callAction } from "@/lib/call-action";
import { formatDate } from "@/lib/tz";
import { cn } from "@/lib/utils";
import { moveTask } from "./actions";
import { TASK_STATUSES, taskStatusLabel } from "./schema";
import type { TaskRow } from "./queries";
import { NewTaskButton } from "./task-buttons";
import type { TaskFormOptions } from "./task-form";

type Status = (typeof TASK_STATUSES)[number];

const ACCENT: Record<Status, string> = {
  todo: "bg-subtle", in_progress: "bg-info", in_review: "bg-gold", completed: "bg-success", blocked: "bg-danger",
};

export function TaskBoard({
  tasks,
  today,
  canWrite,
  options,
}: {
  tasks: TaskRow[];
  today: string;
  canWrite: boolean;
  options: TaskFormOptions;
}) {
  const router = useRouter();
  const [items, setItems] = React.useState(tasks);
  const [source, setSource] = React.useState(tasks);
  if (tasks !== source) {
    // Fresh server data (after refresh) replaces the optimistic copy.
    setSource(tasks);
    setItems(tasks);
  }
  const [activeId, setActiveId] = React.useState<string | null>(null);
  // A stable id keeps dnd-kit's generated aria attributes identical on server and client.
  const dndId = React.useId();
  const itemsRef = React.useRef(items);
  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  // Keyboard moves jump a whole column per arrow press (the default moves 25px).
  const columnKeys = React.useCallback<KeyboardCoordinateGetter>((event, { context }) => {
    const dir = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
    const { active, over, droppableRects, collisionRect } = context;
    if (!dir || !active || !collisionRect) return undefined;
    event.preventDefault();
    const from = (over?.id as Status | undefined) ?? (itemsRef.current.find((t) => t.id === active.id)?.status as Status | undefined);
    const next = from ? TASK_STATUSES[TASK_STATUSES.indexOf(from) + dir] : undefined;
    const rect = next ? droppableRects.get(next) : undefined;
    if (!rect) return undefined;
    return { x: rect.left + rect.width / 2 - collisionRect.width / 2, y: Math.max(collisionRect.top, rect.top + 8) };
  }, []);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeys }),
  );
  const columns = TASK_STATUSES.map((s) => ({ status: s, tasks: items.filter((t) => t.status === s).sort((a, b) => a.position - b.position) }));
  const active = items.find((t) => t.id === activeId) ?? null;
  const title = (id: string | number) => items.find((t) => t.id === id)?.title ?? "task";

  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up ${title(a.id)}.`,
    onDragOver: ({ active: a, over }) => (over ? `${title(a.id)} is over ${taskStatusLabel(String(over.id))}.` : `${title(a.id)} is no longer over a column.`),
    onDragEnd: ({ active: a, over }) => (over ? `${title(a.id)} moved to ${taskStatusLabel(String(over.id))}.` : `${title(a.id)} was dropped.`),
    onDragCancel: ({ active: a }) => `Moving ${title(a.id)} was cancelled.`,
  };

  async function onDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const id = String(e.active.id);
    const to = e.over ? (String(e.over.id) as Status) : null;
    const task = items.find((t) => t.id === id);
    if (!task || !to || task.status === to) return;
    const maxPos = Math.max(0, ...items.filter((t) => t.status === to).map((t) => t.position));
    const position = maxPos + 1;
    const previous = items;
    setItems((list) => list.map((t) => (t.id === id ? { ...t, status: to, position } : t)));
    const res = await callAction(() => moveTask({ id, status: to, position }));
    if (!res.ok) {
      setItems(previous);
      toast.error(res.error);
      return;
    }
    if (res.message) toast.success(res.message);
    router.refresh();
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: "To move a task, press space or enter, use the arrow keys to choose a column, then press space or enter again. Press escape to cancel." },
      }}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={onDragEnd}
    >
      <div className="-mx-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
        <div className="grid min-w-[1100px] grid-cols-5 gap-3">
          {columns.map((col) => (
            <Column key={col.status} status={col.status} count={col.tasks.length} canWrite={canWrite} options={options}>
              {col.tasks.map((t) => <Card key={t.id} task={t} today={today} draggable={canWrite} />)}
            </Column>
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>{active ? <CardBody task={active} today={today} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}

function Column({ status, count, canWrite, options, children }: { status: Status; count: number; canWrite: boolean; options: TaskFormOptions; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section aria-label={`${taskStatusLabel(status)} column, ${count} task${count === 1 ? "" : "s"}`} className="flex min-w-0 flex-col">
      <header className="mb-2 flex items-center justify-between px-1">
        <h2 className="flex items-center gap-2 text-[13px] font-medium">
          <span className={cn("size-2 rounded-full", ACCENT[status])} aria-hidden />
          {taskStatusLabel(status)}
          <span className="tabular text-xs text-subtle">{count}</span>
        </h2>
        {canWrite && <NewTaskButton options={options} defaults={{ status }} size="icon-sm" variant="ghost" label={`Add task to ${taskStatusLabel(status)}`} />}
      </header>
      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-40 flex-1 flex-col gap-2 rounded-lg border border-dashed p-1.5 transition-colors",
          isOver ? "border-gold/60 bg-gold-soft" : "border-transparent bg-surface-2/40",
        )}
      >
        {children}
        {count === 0 && <p className="px-2 py-6 text-center text-xs text-subtle">No tasks</p>}
      </div>
    </section>
  );
}

function Card({ task, today, draggable }: { task: TaskRow; today: string; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: !draggable });
  return (
    <div ref={setNodeRef} className={cn(isDragging && "opacity-40")}>
      <CardBody task={task} today={today} handle={draggable ? { ...attributes, ...listeners } : undefined} />
    </div>
  );
}

function CardBody({
  task, today, overlay, handle,
}: {
  task: TaskRow;
  today: string;
  overlay?: boolean;
  handle?: React.HTMLAttributes<HTMLButtonElement>;
}) {
  const overdue = task.due_date && task.due_date < today && task.status !== "completed";
  const comments = task.comments?.[0]?.count ?? 0;
  const files = task.attachments?.[0]?.count ?? 0;
  return (
    <article className={cn("group relative rounded-md border border-border bg-surface p-2.5 shadow-sm", overlay && "rotate-1 border-gold/50 shadow-xl shadow-black/40")}>
      <div className="flex items-start gap-1.5">
        {handle && (
          <button
            type="button"
            {...handle}
            aria-label={`Move ${task.title}`}
            className="mt-0.5 -ml-1 cursor-grab touch-none rounded p-0.5 text-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </button>
        )}
        <Link href={`/tasks/${task.id}`} className="min-w-0 flex-1 text-[13px] leading-snug font-medium break-words hover:text-gold">
          {task.title}
        </Link>
      </div>
      {(task.project || task.client) && (
        <p className="mt-1 truncate text-xs text-muted">{task.project?.name ?? task.client?.name}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PriorityBadge priority={task.priority} />
        {task.due_date && (
          <span className={cn("inline-flex items-center gap-1 text-xs", overdue ? "text-danger" : "text-muted")}>
            <CalendarDays className="size-3" aria-hidden /> {formatDate(task.due_date, "short")}
            {overdue && <span className="sr-only">(overdue)</span>}
          </span>
        )}
        {comments > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-subtle" title={`${comments} comments`}><MessageSquare className="size-3" aria-hidden />{comments}</span>}
        {files > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-subtle" title={`${files} files`}><Paperclip className="size-3" aria-hidden />{files}</span>}
        <span className="ml-auto">
          {task.assignee ? <Avatar name={task.assignee.full_name} src={task.assignee.avatar_url} size={20} /> : <span className="text-[11px] text-subtle">Unassigned</span>}
        </span>
      </div>
    </article>
  );
}
