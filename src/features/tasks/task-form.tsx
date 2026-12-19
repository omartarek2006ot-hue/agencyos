"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { humanize } from "@/lib/utils";
import { PRIORITIES } from "@/features/projects/schema";
import { TASK_STATUSES, taskSchema, taskStatusLabel, type TaskInput } from "./schema";
import { createTaskFull, updateTask } from "./actions";

export type TaskFormOptions = {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; client_id: string }[];
  members: { id: string; name: string }[];
};

export type EditableTask = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  due_date: string | null;
  estimated_hours: number | null;
  project_id: string | null;
  client_id: string | null;
  assignee_id: string | null;
  project: { id: string; name: string } | null;
  client: { id: string; name: string } | null;
  assignee: { id: string; full_name: string } | null;
};

export function TaskFormDialog({
  open,
  onOpenChange,
  task,
  options,
  defaults,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  task?: EditableTask;
  options: TaskFormOptions;
  defaults?: Partial<Pick<TaskInput, "projectId" | "clientId" | "status" | "dueDate" | "assigneeId">>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <TaskForm task={task} options={options} defaults={defaults} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function TaskForm({
  task, options, defaults, onDone,
}: {
  task?: EditableTask;
  options: TaskFormOptions;
  defaults?: Partial<Pick<TaskInput, "projectId" | "clientId" | "status" | "dueDate" | "assigneeId">>;
  onDone: () => void;
}) {
  // Keep the task's current links selectable even if the project is closed or the person left.
  const projects = React.useMemo(() => {
    const list = [...options.projects];
    if (task?.project && !list.some((p) => p.id === task.project!.id)) list.unshift({ id: task.project.id, name: task.project.name, client_id: task.client_id ?? "" });
    return list;
  }, [options.projects, task]);
  const clients = React.useMemo(() => {
    const list = [...options.clients];
    if (task?.client && !list.some((c) => c.id === task.client!.id)) list.unshift(task.client);
    return list;
  }, [options.clients, task]);
  const members = React.useMemo(() => {
    const list = [...options.members];
    if (task?.assignee && !list.some((m) => m.id === task.assignee!.id)) list.unshift({ id: task.assignee.id, name: `${task.assignee.full_name} (inactive)` });
    return list;
  }, [options.members, task]);

  const form = useForm<TaskInput>({
    resolver: zodResolver(taskSchema) as never,
    defaultValues: {
      title: task?.title ?? "",
      projectId: task?.project_id ?? defaults?.projectId ?? "",
      clientId: task?.client_id ?? defaults?.clientId ?? "",
      assigneeId: task?.assignee_id ?? defaults?.assigneeId ?? "",
      status: (task?.status as TaskInput["status"]) ?? defaults?.status ?? "todo",
      priority: (task?.priority as TaskInput["priority"]) ?? "medium",
      startDate: task?.start_date ?? "",
      dueDate: task?.due_date ?? defaults?.dueDate ?? "",
      estimatedHours: task?.estimated_hours != null ? String(task.estimated_hours) : "",
      description: task?.description ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => (task ? updateTask(task.id, v) : createTaskFull(v)), () => onDone());
  const e = form.formState.errors;
  const projectId = useWatch({ control: form.control, name: "projectId" });
  const project = projects.find((p) => p.id === projectId);

  React.useEffect(() => {
    // A project's client always wins (the database enforces the same rule).
    if (project) form.setValue("clientId", project.client_id);
  }, [project, form]);

  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{task ? "Edit task" : "New task"}</DialogTitle>
          <DialogDescription>Tasks linked to a project inherit the project&apos;s client.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="tf-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus {...form.register("title")} />
          </FormField>
          <FormField id="tf-project" label="Project" error={e.projectId?.message}>
            <NativeSelect {...form.register("projectId")}>
              <option value="">No project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="tf-client" label="Client" error={e.clientId?.message} hint={projectId ? "Set from the project" : undefined}>
            <NativeSelect disabled={!!projectId} {...form.register("clientId")}>
              <option value="">No client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="tf-assignee" label="Assignee" error={e.assigneeId?.message}>
            <NativeSelect {...form.register("assigneeId")}>
              <option value="">Unassigned</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="tf-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{taskStatusLabel(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="tf-priority" label="Priority" error={e.priority?.message}>
            <NativeSelect {...form.register("priority")}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="tf-hours" label="Estimate (hours)" error={e.estimatedHours?.message}>
            <Input inputMode="decimal" placeholder="e.g. 2.5" {...form.register("estimatedHours")} />
          </FormField>
          <FormField id="tf-start" label="Start date" error={e.startDate?.message}>
            <Input type="date" {...form.register("startDate")} />
          </FormField>
          <FormField id="tf-due" label="Deadline" error={e.dueDate?.message}>
            <Input type="date" {...form.register("dueDate")} />
          </FormField>
          <FormField id="tf-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={5} {...form.register("description")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{task ? <><Save /> Save changes</> : <><Plus /> Create task</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
