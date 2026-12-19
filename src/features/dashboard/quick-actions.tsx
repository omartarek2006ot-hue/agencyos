"use client";

import * as React from "react";
import { callAction } from "@/lib/call-action";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type FieldValues, type UseFormReturn, type Path } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Building2, FolderPlus, ListPlus, Receipt, FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Tooltip } from "@/components/ui/tooltip";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { humanize } from "@/lib/utils";
import type { ActionResult } from "@/lib/actions";
import { CLIENT_STATUSES, clientQuickSchema, type ClientQuickInput } from "@/features/clients/schema";
import { PRIORITIES, PROJECT_STATUSES, PROJECT_TYPES, projectQuickSchema, type ProjectQuickInput } from "@/features/projects/schema";
import { TASK_STATUSES, taskQuickSchema, type TaskQuickInput } from "@/features/tasks/schema";
import { createClientRecord } from "@/features/clients/actions";
import { createProject } from "@/features/projects/actions";
import { createTask } from "@/features/tasks/actions";
import type { QuickCreateOptions } from "./queries";

type Kind = "client" | "project" | "task";

export function QuickActions({
  options,
  can,
}: {
  options: QuickCreateOptions;
  can: { client: boolean; project: boolean; task: boolean; expense: boolean; invoice: boolean };
}) {
  const [open, setOpen] = React.useState<Kind | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {can.client && (
          <Button variant="secondary" size="sm" onClick={() => setOpen("client")}>
            <Building2 /> Add client
          </Button>
        )}
        {can.project && (
          <Button variant="secondary" size="sm" onClick={() => setOpen("project")}>
            <FolderPlus /> Create project
          </Button>
        )}
        {can.task && (
          <Button size="sm" onClick={() => setOpen("task")}>
            <ListPlus /> Create task
          </Button>
        )}
        {can.expense && (
          <Tooltip content="Expense entry is part of Financial Intelligence (Phase 3).">
            <span tabIndex={0}>
              <Button variant="secondary" size="sm" disabled>
                <Receipt /> Record expense
              </Button>
            </span>
          </Tooltip>
        )}
        {can.invoice && (
          <Tooltip content="The invoicing screens arrive in Phase 3. The invoice database layer is already live.">
            <span tabIndex={0}>
              <Button variant="secondary" size="sm" disabled>
                <FileText /> Create invoice
              </Button>
            </span>
          </Tooltip>
        )}
      </div>

      <Dialog open={open === "client"} onOpenChange={(o) => !o && close()}>
        {open === "client" && <ClientDialog options={options} onDone={close} />}
      </Dialog>
      <Dialog open={open === "project"} onOpenChange={(o) => !o && close()}>
        {open === "project" && <ProjectDialog options={options} onDone={close} onNeedClient={() => setOpen("client")} canCreateClient={can.client} />}
      </Dialog>
      <Dialog open={open === "task"} onOpenChange={(o) => !o && close()}>
        {open === "task" && <TaskDialog options={options} onDone={close} />}
      </Dialog>
    </>
  );
}

function useSubmit<T extends FieldValues>(form: UseFormReturn<T>, action: (v: T) => Promise<ActionResult<{ id: string }>>, onDone: () => void) {
  const router = useRouter();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const submit = form.handleSubmit(async () => {
    setServerError(null);
    const res = await callAction(() => action(form.getValues()));
    if (!res.ok) {
      setServerError(res.error);
      Object.entries(res.fieldErrors ?? {}).forEach(([k, msgs]) => form.setError(k as Path<T>, { message: msgs[0] }));
      return;
    }
    toast.success(res.message ?? "Saved");
    onDone();
    router.refresh();
  });
  return { submit, serverError };
}

function ServerError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
      {message}
    </p>
  );
}

function ClientDialog({ options, onDone }: { options: QuickCreateOptions; onDone: () => void }) {
  const form = useForm<ClientQuickInput>({
    resolver: zodResolver(clientQuickSchema) as never,
    defaultValues: { name: "", industry: "", primaryContactName: "", email: "", phone: "", status: "active", accountManagerId: "", startDate: "" },
  });
  const { submit, serverError } = useSubmit(form, createClientRecord, onDone);
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
          <DialogDescription>Create the client record. Full profiles, contracts and social accounts come with the Clients module.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="c-name" label="Company name" error={e.name?.message} required className="sm:col-span-2">
            <Input autoFocus {...form.register("name")} />
          </FormField>
          <FormField id="c-industry" label="Industry" error={e.industry?.message}>
            <Input placeholder="e.g. Beauty, F&B" {...form.register("industry")} />
          </FormField>
          <FormField id="c-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="c-contact" label="Primary contact" error={e.primaryContactName?.message}>
            <Input {...form.register("primaryContactName")} />
          </FormField>
          <FormField id="c-email" label="Email" error={e.email?.message}>
            <Input type="email" {...form.register("email")} />
          </FormField>
          <FormField id="c-phone" label="Phone" error={e.phone?.message}>
            <Input type="tel" {...form.register("phone")} />
          </FormField>
          <FormField id="c-start" label="Start date" error={e.startDate?.message}>
            <Input type="date" {...form.register("startDate")} />
          </FormField>
          <FormField id="c-am" label="Account manager" error={e.accountManagerId?.message} className="sm:col-span-2">
            <NativeSelect {...form.register("accountManagerId")}>
              <option value="">Unassigned</option>
              {options.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <div className="sm:col-span-2"><ServerError message={serverError} /></div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Plus /> Create client</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ProjectDialog({
  options, onDone, onNeedClient, canCreateClient,
}: { options: QuickCreateOptions; onDone: () => void; onNeedClient: () => void; canCreateClient: boolean }) {
  const form = useForm<ProjectQuickInput>({
    resolver: zodResolver(projectQuickSchema) as never,
    defaultValues: {
      name: "", clientId: "", kind: "campaign", type: "social_media_campaign", customType: "", status: "planning",
      priority: "medium", startDate: "", endDate: "", budget: "", currency: options.baseCurrency, ownerId: "", description: "",
    },
  });
  const { submit, serverError } = useSubmit(form, createProject, onDone);
  const e = form.formState.errors;
  const type = useWatch({ control: form.control, name: "type" });

  if (options.clients.length === 0) {
    return (
      <DialogContent>
        <DialogHeader><DialogTitle>Create project</DialogTitle></DialogHeader>
        <DialogBody>
          <p className="text-sm text-muted">Projects belong to a client. Add your first client to continue.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onDone}>Close</Button>
          {canCreateClient && <Button onClick={onNeedClient}><Building2 /> Add client</Button>}
        </DialogFooter>
      </DialogContent>
    );
  }

  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Create project or campaign</DialogTitle>
          <DialogDescription>Campaigns get financial dashboards in Phase 3.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="p-name" label="Name" error={e.name?.message} required className="sm:col-span-2">
            <Input autoFocus {...form.register("name")} />
          </FormField>
          <FormField id="p-client" label="Client" error={e.clientId?.message} required>
            <NativeSelect {...form.register("clientId")}>
              <option value="">Select a client…</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="p-kind" label="Kind" error={e.kind?.message}>
            <NativeSelect {...form.register("kind")}>
              <option value="campaign">Campaign</option>
              <option value="project">Project</option>
            </NativeSelect>
          </FormField>
          <FormField id="p-type" label="Type" error={e.type?.message}>
            <NativeSelect {...form.register("type")}>
              {PROJECT_TYPES.map((t) => <option key={t} value={t}>{t === "other" ? "Other / custom" : humanize(t)}</option>)}
            </NativeSelect>
          </FormField>
          {type === "other" ? (
            <FormField id="p-custom" label="Custom service" error={e.customType?.message} required>
              <Input {...form.register("customType")} />
            </FormField>
          ) : (
            <FormField id="p-priority" label="Priority" error={e.priority?.message}>
              <NativeSelect {...form.register("priority")}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
              </NativeSelect>
            </FormField>
          )}
          <FormField id="p-start" label="Start date" error={e.startDate?.message}>
            <Input type="date" {...form.register("startDate")} />
          </FormField>
          <FormField id="p-end" label="End date" error={e.endDate?.message}>
            <Input type="date" {...form.register("endDate")} />
          </FormField>
          <FormField id="p-budget" label="Budget" error={e.budget?.message} hint="Approved budget for this engagement.">
            <Input inputMode="decimal" placeholder="0.00" {...form.register("budget")} />
          </FormField>
          <FormField id="p-currency" label="Currency" error={e.currency?.message}>
            <NativeSelect {...form.register("currency")}>
              {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="p-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="p-owner" label="Project lead" error={e.ownerId?.message}>
            <NativeSelect {...form.register("ownerId")}>
              <option value="">Unassigned</option>
              {options.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="p-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={3} {...form.register("description")} />
          </FormField>
          <div className="sm:col-span-2"><ServerError message={serverError} /></div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Plus /> Create</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function TaskDialog({ options, onDone }: { options: QuickCreateOptions; onDone: () => void }) {
  const form = useForm<TaskQuickInput>({
    resolver: zodResolver(taskQuickSchema) as never,
    defaultValues: { title: "", projectId: "", clientId: "", assigneeId: "", status: "todo", priority: "medium", dueDate: "", estimatedHours: "", description: "" },
  });
  const { submit, serverError } = useSubmit(form, createTask, onDone);
  const e = form.formState.errors;
  const projectId = useWatch({ control: form.control, name: "projectId" });
  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Create task</DialogTitle>
          <DialogDescription>Linked tasks inherit their client from the project.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="t-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus {...form.register("title")} />
          </FormField>
          <FormField id="t-project" label="Project" error={e.projectId?.message}>
            <NativeSelect {...form.register("projectId")}>
              <option value="">No project</option>
              {options.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="t-client" label="Client" error={e.clientId?.message} hint={projectId ? "Set from the project" : undefined}>
            <NativeSelect disabled={!!projectId} {...form.register("clientId")}>
              <option value="">No client</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="t-assignee" label="Assignee" error={e.assigneeId?.message}>
            <NativeSelect {...form.register("assigneeId")}>
              <option value="">Unassigned</option>
              {options.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="t-due" label="Due date" error={e.dueDate?.message}>
            <Input type="date" {...form.register("dueDate")} />
          </FormField>
          <FormField id="t-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{s === "todo" ? "To Do" : humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="t-priority" label="Priority" error={e.priority?.message}>
            <NativeSelect {...form.register("priority")}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="t-hours" label="Estimate (hours)" error={e.estimatedHours?.message}>
            <Input inputMode="decimal" {...form.register("estimatedHours")} />
          </FormField>
          <FormField id="t-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={3} {...form.register("description")} />
          </FormField>
          <div className="sm:col-span-2"><ServerError message={serverError} /></div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Plus /> Create task</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
