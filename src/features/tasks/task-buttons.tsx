"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useRunAction } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { TaskFormDialog, type EditableTask, type TaskFormOptions } from "./task-form";
import { deleteTask, moveTask } from "./actions";
import { TASK_STATUSES, taskStatusLabel, type TaskInput } from "./schema";

export function NewTaskButton({
  options,
  defaults,
  label = "New task",
  variant = "primary",
  size = "sm",
}: {
  options: TaskFormOptions;
  defaults?: Partial<Pick<TaskInput, "projectId" | "clientId" | "status" | "dueDate" | "assigneeId">>;
  label?: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "icon-sm";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)} aria-label={size === "icon-sm" ? label : undefined}>
        <Plus /> {size === "icon-sm" ? null : label}
      </Button>
      <TaskFormDialog open={open} onOpenChange={setOpen} options={options} defaults={defaults} />
    </>
  );
}

export function TaskStatusSelect({ id, status, title, className }: { id: string; status: string; title: string; className?: string }) {
  const { run, busy } = useRunAction();
  const [value, setValue] = React.useState(status);
  const [last, setLast] = React.useState(status);
  if (status !== last) {
    setLast(status);
    setValue(status);
  }
  return (
    <NativeSelect
      aria-label={`Status of ${title}`}
      className={className ?? "h-7 w-32 text-xs"}
      value={value}
      disabled={busy !== null}
      onChange={async (e) => {
        const next = e.target.value;
        setValue(next);
        const res = await run("status", () => moveTask({ id, status: next as TaskInput["status"] }));
        if (!res.ok) setValue(status);
      }}
    >
      {TASK_STATUSES.map((s) => <option key={s} value={s}>{taskStatusLabel(s)}</option>)}
    </NativeSelect>
  );
}

export function TaskActions({
  task,
  options,
  canWrite,
  canDelete,
  afterDelete,
}: {
  task: EditableTask;
  options: TaskFormOptions;
  canWrite: boolean;
  canDelete: boolean;
  afterDelete?: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  if (!canWrite && !canDelete) return null;

  async function remove() {
    const res = await callAction(() => deleteTask(task.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Task deleted.");
    if (afterDelete) router.push(afterDelete);
    else router.refresh();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${task.title}`}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite && <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> Edit task</DropdownMenuItem>}
          {canDelete && (
            <DropdownMenuItem className="text-danger" onSelect={() => setConfirm(true)}><Trash2 className="text-danger!" /> Delete task</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <TaskFormDialog open={editing} onOpenChange={setEditing} task={task} options={options} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${task.title}”?`}
        description="The task, its comments and files are deleted permanently."
        confirmLabel="Delete task"
        onConfirm={remove}
      />
    </>
  );
}

export function EditTaskButton({ task, options }: { task: EditableTask; options: TaskFormOptions }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Pencil /> Edit</Button>
      <TaskFormDialog open={open} onOpenChange={setOpen} task={task} options={options} />
    </>
  );
}
