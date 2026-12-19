"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Plus, Save, Trash2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { humanize } from "@/lib/utils";
import { PRODUCTION_KINDS, PRODUCTION_STAGES, crewSchema, productionSchema, type CrewInput, type ProductionInput } from "./schema";
import { addCrew, deleteProduction, removeCrew, saveProduction, setProductionStage } from "./actions";
import type { StudioOptions } from "./queries";

/** A production as the form needs it; times are already in the org's time zone. */
export type EditableProduction = {
  id: string;
  title: string;
  project_id: string;
  deliverable_id: string | null;
  kind: string;
  stage: string;
  session_date: string | null;
  start_time: string | null;
  end_time: string | null;
  due_date: string | null;
  location: string | null;
  lead_id: string | null;
  notes: string | null;
  project: { id: string; name: string } | null;
  client_id: string;
  lead: { id: string; full_name: string } | null;
};

type Defaults = Partial<Pick<ProductionInput, "projectId" | "kind" | "sessionDate">>;

export function ProductionDialog({ open, onOpenChange, job, options, defaults }: {
  open: boolean; onOpenChange: (o: boolean) => void; job?: EditableProduction; options: StudioOptions; defaults?: Defaults;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <ProductionForm job={job} options={options} defaults={defaults} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function ProductionForm({ job, options, defaults, onDone }: { job?: EditableProduction; options: StudioOptions; defaults?: Defaults; onDone: () => void }) {
  const router = useRouter();
  const projects = React.useMemo(() => {
    const list = [...options.projects];
    if (job?.project && !list.some((p) => p.id === job.project!.id)) list.unshift({ ...job.project, client_id: job.client_id });
    return list;
  }, [options.projects, job]);
  const members = React.useMemo(() => {
    const list = [...options.members];
    if (job?.lead && !list.some((m) => m.id === job.lead!.id)) list.unshift({ id: job.lead.id, name: `${job.lead.full_name} (inactive)` });
    return list;
  }, [options.members, job]);
  const clientName = React.useMemo(() => new Map(options.clients.map((c) => [c.id, c.name])), [options.clients]);

  const form = useForm<ProductionInput>({
    resolver: zodResolver(productionSchema) as never,
    defaultValues: {
      title: job?.title ?? "",
      projectId: job?.project_id ?? defaults?.projectId ?? "",
      deliverableId: job?.deliverable_id ?? "",
      kind: (job?.kind as ProductionInput["kind"]) ?? defaults?.kind ?? "photography",
      stage: (job?.stage as ProductionInput["stage"]) ?? "planning",
      sessionDate: job?.session_date ?? defaults?.sessionDate ?? "",
      startTime: job?.start_time ?? "",
      endTime: job?.end_time ?? "",
      dueDate: job?.due_date ?? "",
      location: job?.location ?? "",
      leadId: job?.lead_id ?? "",
      notes: job?.notes ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveProduction(job?.id ?? null, v), (data) => {
    onDone();
    if (!job) router.push(`/studio/production/${data.id}`);
  });
  const e = form.formState.errors;
  const projectId = useWatch({ control: form.control, name: "projectId" });
  const deliverables = options.deliverables.filter((d) => d.project_id === projectId);

  React.useEffect(() => {
    const current = form.getValues("deliverableId");
    if (current && !deliverables.some((d) => d.id === current)) form.setValue("deliverableId", "");
  }, [deliverables, form]);

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{job ? "Edit production" : "Schedule production"}</DialogTitle>
          <DialogDescription>Photo sessions, video shoots, editing and design work, tied to a project.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="pj-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus placeholder="e.g. Winter lookbook shoot" {...form.register("title")} />
          </FormField>
          <FormField id="pj-project" label="Project" error={e.projectId?.message} required>
            <NativeSelect {...form.register("projectId")}>
              <option value="">Choose a project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name} · {clientName.get(p.client_id) ?? "Client"}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pj-deliverable" label="Deliverable" error={e.deliverableId?.message} hint={projectId && deliverables.length === 0 ? "This project has no deliverables" : undefined}>
            <NativeSelect disabled={!projectId || deliverables.length === 0} {...form.register("deliverableId")}>
              <option value="">None</option>
              {deliverables.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pj-kind" label="Type" error={e.kind?.message} required>
            <NativeSelect {...form.register("kind")}>
              {PRODUCTION_KINDS.map((k) => <option key={k} value={k}>{humanize(k)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pj-stage" label="Stage" error={e.stage?.message}>
            <NativeSelect {...form.register("stage")}>
              {PRODUCTION_STAGES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pj-date" label="Session date" error={e.sessionDate?.message} hint="Shoot or working day">
            <Input type="date" {...form.register("sessionDate")} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="pj-start" label="Starts" error={e.startTime?.message}>
              <Input type="time" {...form.register("startTime")} />
            </FormField>
            <FormField id="pj-end" label="Ends" error={e.endTime?.message}>
              <Input type="time" {...form.register("endTime")} />
            </FormField>
          </div>
          <FormField id="pj-due" label="Delivery due" error={e.dueDate?.message}>
            <Input type="date" {...form.register("dueDate")} />
          </FormField>
          <FormField id="pj-lead" label="Lead" error={e.leadId?.message}>
            <NativeSelect {...form.register("leadId")}>
              <option value="">No lead</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="pj-location" label="Location" error={e.location?.message} className="sm:col-span-2">
            <Input placeholder="Studio, address or online" {...form.register("location")} />
          </FormField>
          <FormField id="pj-notes" label="Notes" error={e.notes?.message} hint="Shot list, call sheet, equipment" className="sm:col-span-2">
            <Textarea rows={4} {...form.register("notes")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{job ? <><Save /> Save changes</> : <><Plus /> Schedule</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function NewProductionButton({ options, defaults, label = "Schedule production", variant = "primary" }: {
  options: StudioOptions; defaults?: Defaults; label?: string; variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <ProductionDialog open={open} onOpenChange={setOpen} options={options} defaults={defaults} />
    </>
  );
}

export function StageSelect({ id, stage, title }: { id: string; stage: string; title: string }) {
  const { run, busy } = useRunAction();
  const [value, setValue] = React.useState(stage);
  const [last, setLast] = React.useState(stage);
  if (stage !== last) {
    setLast(stage);
    setValue(stage);
  }
  return (
    <NativeSelect aria-label={`Stage of ${title}`} className="h-7 w-36 text-xs" value={value} disabled={busy !== null}
      onChange={async (ev) => {
        const next = ev.target.value;
        setValue(next);
        const res = await run("stage", () => setProductionStage(id, next));
        if (!res.ok) setValue(stage);
      }}>
      {PRODUCTION_STAGES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
    </NativeSelect>
  );
}

export function ProductionActions({ job, options, afterDelete }: { job: EditableProduction; options: StudioOptions; afterDelete?: string }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  async function remove() {
    const res = await callAction(() => deleteProduction(job.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Deleted.");
    if (afterDelete) router.push(afterDelete);
    else router.refresh();
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${job.title}`}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> Edit</DropdownMenuItem>
          <DropdownMenuItem className="text-danger" onSelect={() => setConfirm(true)}><Trash2 className="text-danger!" /> Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ProductionDialog open={editing} onOpenChange={setEditing} job={job} options={options} />
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Delete “${job.title}”?`}
        description="The production and its crew list are deleted. Files in the media library are kept."
        confirmLabel="Delete" onConfirm={remove} />
    </>
  );
}

export function EditProductionButton({ job, options }: { job: EditableProduction; options: StudioOptions }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Pencil /> Edit</Button>
      <ProductionDialog open={open} onOpenChange={setOpen} job={job} options={options} />
    </>
  );
}

export function CrewPanel({ jobId, crew, members, canWrite }: {
  jobId: string;
  crew: { user_id: string; role_label: string | null; name: string }[];
  members: { id: string; name: string }[];
  canWrite: boolean;
}) {
  const { run, busy } = useRunAction();
  const available = members.filter((m) => !crew.some((c) => c.user_id === m.id));
  const form = useForm<CrewInput>({
    resolver: zodResolver(crewSchema) as never,
    defaultValues: { jobId, userId: "", roleLabel: "" },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => addCrew(v), () => form.reset({ jobId, userId: "", roleLabel: "" }));
  const e = form.formState.errors;
  return (
    <div className="flex flex-col gap-3">
      {crew.length === 0 ? (
        <p className="text-sm text-muted">No one assigned yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {crew.map((c) => (
            <li key={c.user_id} className="flex items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{c.name}</p>
                {c.role_label && <p className="text-xs text-muted">{c.role_label}</p>}
              </div>
              {canWrite && (
                <Button size="icon-sm" variant="ghost" aria-label={`Remove ${c.name}`} loading={busy === c.user_id}
                  onClick={() => run(c.user_id, () => removeCrew(jobId, c.user_id))}><X /></Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <form onSubmit={submit} noValidate className="grid gap-2 border-t border-border pt-3">
          <FormField id="crew-user" label="Add crew member" error={e.userId?.message}>
            <NativeSelect {...form.register("userId")} disabled={available.length === 0}>
              <option value="">{available.length ? "Choose someone" : "Everyone is assigned"}</option>
              {available.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="crew-role" label="Role on set" error={e.roleLabel?.message}>
            <Input placeholder="e.g. Second shooter" {...form.register("roleLabel")} />
          </FormField>
          <ServerError message={serverError} />
          <Button type="submit" size="sm" variant="secondary" loading={form.formState.isSubmitting} disabled={available.length === 0}>
            <UserPlus /> Add to crew
          </Button>
        </form>
      )}
    </div>
  );
}
