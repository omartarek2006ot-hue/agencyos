"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Avatar } from "@/components/ui/misc";
import {
  DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { humanize, cn } from "@/lib/utils";
import { PRIORITIES, PROJECT_STATUSES, PROJECT_TYPES, projectSchema, type ProjectInput } from "./schema";
import { createProjectFull, updateProject } from "./actions";

export type ProjectFormOptions = {
  clients: { id: string; name: string }[];
  members: { id: string; name: string }[];
  currencies: string[];
  baseCurrency: string;
};

export type EditableProject = {
  id: string;
  name: string;
  client_id: string;
  kind: "project" | "campaign";
  type: string;
  custom_type: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  end_date: string | null;
  budget: string | null;
  currency: string;
  owner_id: string | null;
  description: string | null;
  member_ids: string[];
};

export function ProjectForm({
  project,
  options,
  defaults,
  onDone,
}: {
  project?: EditableProject;
  options: ProjectFormOptions;
  defaults?: { clientId?: string; kind?: "project" | "campaign" };
  onDone: () => void;
}) {
  const router = useRouter();
  const form = useForm<ProjectInput>({
    resolver: zodResolver(projectSchema) as never,
    defaultValues: {
      name: project?.name ?? "",
      clientId: project?.client_id ?? defaults?.clientId ?? "",
      kind: project?.kind ?? defaults?.kind ?? "project",
      type: (project?.type as ProjectInput["type"]) ?? "social_media_campaign",
      customType: project?.custom_type ?? "",
      status: (project?.status as ProjectInput["status"]) ?? "planning",
      priority: (project?.priority as ProjectInput["priority"]) ?? "medium",
      startDate: project?.start_date ?? "",
      endDate: project?.end_date ?? "",
      budget: project?.budget ?? "",
      currency: project?.currency ?? options.baseCurrency,
      ownerId: project?.owner_id ?? "",
      description: project?.description ?? "",
      memberIds: project?.member_ids ?? [],
    },
  });
  const { submit, serverError } = useActionSubmit(
    form,
    (v) => (project ? updateProject(project.id, v) : createProjectFull(v)),
    (data) => {
      onDone();
      if (!project) router.push(`/projects/${data.id}`);
    },
  );
  const e = form.formState.errors;
  const type = useWatch({ control: form.control, name: "type" });
  const kind = useWatch({ control: form.control, name: "kind" });
  const memberIds = useWatch({ control: form.control, name: "memberIds" }) ?? [];
  const noun = kind === "campaign" ? "campaign" : "project";
  const toggleMember = (id: string) =>
    form.setValue("memberIds", memberIds.includes(id) ? memberIds.filter((m) => m !== id) : [...memberIds, id], { shouldDirty: true });

  if (!project && options.clients.length === 0) {
    return (
      <DialogContent>
        <DialogHeader><DialogTitle>New project</DialogTitle></DialogHeader>
        <DialogBody><p className="text-sm text-muted">Projects and campaigns belong to a client. Add a client first from the Clients page.</p></DialogBody>
        <DialogFooter><Button variant="secondary" onClick={onDone}>Close</Button></DialogFooter>
      </DialogContent>
    );
  }

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{project ? `Edit ${project.name}` : `New ${noun}`}</DialogTitle>
          <DialogDescription>Campaigns are projects that run advertising; they also get a financial dashboard under Campaign Financials.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="pf-name" label="Name" error={e.name?.message} required className="sm:col-span-2">
            <Input autoFocus {...form.register("name")} />
          </FormField>
          <FormField id="pf-client" label="Client" error={e.clientId?.message} required>
            <NativeSelect {...form.register("clientId")}>
              <option value="">Select a client…</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pf-kind" label="Kind" error={e.kind?.message}>
            <NativeSelect {...form.register("kind")}>
              <option value="project">Project</option>
              <option value="campaign">Campaign</option>
            </NativeSelect>
          </FormField>
          <FormField id="pf-type" label="Service type" error={e.type?.message}>
            <NativeSelect {...form.register("type")}>
              {PROJECT_TYPES.map((t) => <option key={t} value={t}>{t === "other" ? "Other / custom" : humanize(t)}</option>)}
            </NativeSelect>
          </FormField>
          {type === "other" ? (
            <FormField id="pf-custom" label="Custom service" error={e.customType?.message} required>
              <Input {...form.register("customType")} />
            </FormField>
          ) : <div className="hidden sm:block" />}
          <FormField id="pf-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pf-priority" label="Priority" error={e.priority?.message}>
            <NativeSelect {...form.register("priority")}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pf-start" label="Start date" error={e.startDate?.message}>
            <Input type="date" {...form.register("startDate")} />
          </FormField>
          <FormField id="pf-end" label="End date" error={e.endDate?.message}>
            <Input type="date" {...form.register("endDate")} />
          </FormField>
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <FormField id="pf-budget" label="Budget" error={e.budget?.message}>
              <Input inputMode="decimal" placeholder="0.00" {...form.register("budget")} />
            </FormField>
            <FormField id="pf-currency" label="Currency" error={e.currency?.message}>
              <NativeSelect {...form.register("currency")}>
                {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </FormField>
          </div>
          <FormField id="pf-owner" label={`${kind === "campaign" ? "Campaign" : "Project"} lead`} error={e.ownerId?.message}>
            <NativeSelect {...form.register("ownerId")}>
              <option value="">Unassigned</option>
              {options.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-[13px] font-medium text-foreground/90">Assigned team</legend>
            <div className="grid max-h-44 gap-1 overflow-y-auto rounded-md border border-border p-1.5 sm:grid-cols-2">
              {options.members.map((m) => {
                const on = memberIds.includes(m.id);
                return (
                  <label key={m.id} className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-surface-2", on && "bg-gold-soft")}>
                    <input type="checkbox" className="accent-gold" checked={on} onChange={() => toggleMember(m.id)} />
                    <Avatar name={m.name} size={20} />
                    <span className="truncate">{m.name}</span>
                  </label>
                );
              })}
            </div>
            {e.memberIds && <p className="mt-1 text-xs text-danger">{e.memberIds.message ?? "Check the team selection."}</p>}
          </fieldset>
          <FormField id="pf-desc" label="Description" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={4} {...form.register("description")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            {project ? <><Save /> Save changes</> : <><Plus /> Create {noun}</>}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
