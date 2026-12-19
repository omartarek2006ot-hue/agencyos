"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, Circle, Flag, MoreHorizontal, Package, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Avatar } from "@/components/ui/misc";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import {
  Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/shared/empty-state";
import { DeliverableStatusBadge } from "@/components/shared/status";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { formatDate } from "@/lib/tz";
import { humanize, cn } from "@/lib/utils";
import { DELIVERABLE_STATUSES, deliverableSchema, milestoneSchema, type DeliverableInput, type MilestoneInput } from "./schema";
import { deleteDeliverable, deleteMilestone, saveDeliverable, saveMilestone, setDeliverableStatus, toggleMilestone } from "./actions";
import type { DeliverableRow, MilestoneRow } from "./queries";
import { ActionError } from "@/lib/call-action";

// ---- Milestones -----------------------------------------------------------------

export function MilestonesPanel({ projectId, items, canWrite, today }: { projectId: string; items: MilestoneRow[]; canWrite: boolean; today: string }) {
  const [editing, setEditing] = React.useState<MilestoneRow | "new" | null>(null);
  const [removing, setRemoving] = React.useState<MilestoneRow | null>(null);
  const { run, busy } = useRunAction();
  const done = items.filter((m) => m.completed_at).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{items.length ? `${done} of ${items.length} reached` : "Key checkpoints on the way to delivery."}</p>
        {canWrite && <Button size="sm" variant="secondary" onClick={() => setEditing("new")}><Plus /> Add milestone</Button>}
      </div>
      {items.length === 0 ? (
        <EmptyState compact icon={Flag} title="No milestones yet" />
      ) : (
        <ol className="relative flex flex-col">
          {items.map((m, i) => {
            const late = !m.completed_at && m.due_date && m.due_date < today;
            return (
              <li key={m.id} className="relative flex gap-3 pb-4 last:pb-0">
                {i < items.length - 1 && <span className="absolute top-6 left-[9px] h-[calc(100%-1.25rem)] w-px bg-border" aria-hidden />}
                {canWrite ? (
                  <button
                    type="button"
                    className="relative z-10 mt-0.5 shrink-0 rounded-full text-muted hover:text-gold disabled:opacity-50"
                    aria-label={m.completed_at ? `Mark “${m.title}” as not reached` : `Mark “${m.title}” as reached`}
                    aria-pressed={Boolean(m.completed_at)}
                    disabled={busy === m.id}
                    onClick={() => void run(m.id, () => toggleMilestone(m.id, !m.completed_at))}
                  >
                    {m.completed_at ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5" />}
                  </button>
                ) : (
                  <span className="relative z-10 mt-0.5 shrink-0">{m.completed_at ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5 text-muted" />}</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className={cn("text-[13px] font-medium", m.completed_at && "text-muted line-through decoration-subtle")}>{m.title}</p>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className={cn("tabular text-xs", late ? "text-danger" : "text-muted")}>{formatDate(m.due_date, "short")}</span>
                      {canWrite && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Actions for ${m.title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing(m)}><Pencil /> Edit</DropdownMenuItem>
                            <DropdownMenuItem className="text-danger" onSelect={() => setRemoving(m)}><Trash2 className="text-danger!" /> Delete</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </div>
                  {m.description && <p className="mt-0.5 text-xs whitespace-pre-wrap text-muted">{m.description}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        {editing !== null && <MilestoneForm projectId={projectId} milestone={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Delete milestone “${removing?.title ?? ""}”?`}
        description="This cannot be undone."
        confirmLabel="Delete milestone"
        onConfirm={async () => {
          if (!removing) return;
          const res = await run(removing.id, () => deleteMilestone(removing.id));
          if (!res.ok) throw new ActionError(res.error);
        }}
      />
    </div>
  );
}

function MilestoneForm({ projectId, milestone, onDone }: { projectId: string; milestone?: MilestoneRow; onDone: () => void }) {
  const form = useForm<MilestoneInput>({
    resolver: zodResolver(milestoneSchema) as never,
    defaultValues: { title: milestone?.title ?? "", dueDate: milestone?.due_date ?? "", description: milestone?.description ?? "" },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveMilestone(projectId, milestone?.id ?? null, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader><DialogTitle>{milestone ? "Edit milestone" : "Add milestone"}</DialogTitle></DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <FormField id="ms-title" label="Title" error={e.title?.message} required><Input autoFocus {...form.register("title")} /></FormField>
          <FormField id="ms-due" label="Target date" error={e.dueDate?.message}><Input type="date" {...form.register("dueDate")} /></FormField>
          <FormField id="ms-desc" label="Notes" error={e.description?.message}><Textarea rows={3} {...form.register("description")} /></FormField>
          <ServerError message={serverError} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{milestone ? <><Save /> Save</> : <><Plus /> Add milestone</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

// ---- Deliverables ---------------------------------------------------------------

export function DeliverablesPanel({
  projectId, items, canWrite, members, today,
}: {
  projectId: string;
  items: DeliverableRow[];
  canWrite: boolean;
  members: { id: string; name: string }[];
  today: string;
}) {
  const [editing, setEditing] = React.useState<DeliverableRow | "new" | null>(null);
  const [removing, setRemoving] = React.useState<DeliverableRow | null>(null);
  const { run, busy } = useRunAction();
  const delivered = items.filter((d) => d.status === "delivered" || d.status === "approved").length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{items.length ? `${delivered} of ${items.length} approved or delivered` : "What this engagement promises to hand over."}</p>
        {canWrite && <Button size="sm" variant="secondary" onClick={() => setEditing("new")}><Plus /> Add deliverable</Button>}
      </div>
      {items.length === 0 ? (
        <EmptyState compact icon={Package} title="No deliverables yet" description="For example: 12 feed posts, 1 brand book, 3 reels." />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {items.map((d) => {
            const late = d.due_date && d.due_date < today && !["delivered", "approved"].includes(d.status);
            return (
              <li key={d.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">
                    {d.quantity > 1 && <span className="tabular mr-1.5 text-gold">{d.quantity}×</span>}{d.title}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    <span className={cn("tabular", late && "text-danger")}>Due {formatDate(d.due_date, "short")}</span>
                    {d.assignee && <span className="inline-flex items-center gap-1"><Avatar name={d.assignee.full_name} src={d.assignee.avatar_url} size={16} /> {d.assignee.full_name}</span>}
                    {d.description && <span className="truncate">{d.description}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {canWrite ? (
                    <NativeSelect
                      aria-label={`Status of ${d.title}`}
                      className="h-7 w-32 text-xs"
                      value={d.status}
                      disabled={busy === d.id}
                      onChange={(e) => void run(d.id, () => setDeliverableStatus(d.id, e.target.value))}
                    >
                      {DELIVERABLE_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                    </NativeSelect>
                  ) : <DeliverableStatusBadge status={d.status} />}
                  {canWrite && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`Actions for ${d.title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(d)}><Pencil /> Edit</DropdownMenuItem>
                        <DropdownMenuItem className="text-danger" onSelect={() => setRemoving(d)}><Trash2 className="text-danger!" /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        {editing !== null && (
          <DeliverableForm projectId={projectId} deliverable={editing === "new" ? undefined : editing} members={members} onDone={() => setEditing(null)} />
        )}
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Delete deliverable “${removing?.title ?? ""}”?`}
        description="This cannot be undone."
        confirmLabel="Delete deliverable"
        onConfirm={async () => {
          if (!removing) return;
          const res = await run(removing.id, () => deleteDeliverable(removing.id));
          if (!res.ok) throw new ActionError(res.error);
        }}
      />
    </div>
  );
}

function DeliverableForm({
  projectId, deliverable, members, onDone,
}: {
  projectId: string;
  deliverable?: DeliverableRow;
  members: { id: string; name: string }[];
  onDone: () => void;
}) {
  const form = useForm<DeliverableInput>({
    resolver: zodResolver(deliverableSchema) as never,
    defaultValues: {
      title: deliverable?.title ?? "",
      quantity: String(deliverable?.quantity ?? 1),
      dueDate: deliverable?.due_date ?? "",
      status: (deliverable?.status as DeliverableInput["status"]) ?? "not_started",
      assigneeId: deliverable?.assignee_id ?? "",
      description: deliverable?.description ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveDeliverable(projectId, deliverable?.id ?? null, v), () => onDone());
  const e = form.formState.errors;
  return (
    <DialogContent>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader><DialogTitle>{deliverable ? "Edit deliverable" : "Add deliverable"}</DialogTitle></DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-[1fr_6rem]">
          <FormField id="dl-title" label="Deliverable" error={e.title?.message} required><Input autoFocus placeholder="e.g. Feed posts" {...form.register("title")} /></FormField>
          <FormField id="dl-qty" label="Quantity" error={e.quantity?.message}><Input inputMode="numeric" {...form.register("quantity")} /></FormField>
          <FormField id="dl-due" label="Due date" error={e.dueDate?.message} className="sm:col-span-2"><Input type="date" {...form.register("dueDate")} /></FormField>
          <FormField id="dl-status" label="Status" error={e.status?.message} className="sm:col-span-2">
            <NativeSelect {...form.register("status")}>{DELIVERABLE_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</NativeSelect>
          </FormField>
          <FormField id="dl-assignee" label="Owner" error={e.assigneeId?.message} className="sm:col-span-2">
            <NativeSelect {...form.register("assigneeId")}>
              <option value="">Unassigned</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="dl-desc" label="Notes" error={e.description?.message} className="sm:col-span-2"><Textarea rows={3} {...form.register("description")} /></FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{deliverable ? <><Save /> Save</> : <><Plus /> Add deliverable</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
