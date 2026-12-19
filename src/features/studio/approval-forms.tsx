"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Check, CheckCircle2, Loader2, MessageSquare, RotateCcw, Send, Undo2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { cn } from "@/lib/utils";
import {
  decisionSchema, resubmitSchema, submitApprovalSchema,
  type DecisionInput, type ResubmitInput, type SubmitApprovalInput,
} from "./schema";
import { decideApproval, listClientMedia, resubmitApproval, submitApproval, withdrawApproval } from "./actions";
import type { StudioOptions } from "./queries";

type PickAsset = { id: string; title: string; kind: string };

/** Checkbox list of one client's files (loaded on demand). */
function AssetPicker({ clientId, value, onChange, error, preset }: {
  clientId: string | null; value: string[]; onChange: (ids: string[]) => void; error?: string; preset?: PickAsset[];
}) {
  // Results are keyed by client so a stale response never shows for another client.
  const [loaded, setLoaded] = React.useState<{ clientId: string; files: PickAsset[] | null; error: string | null } | null>(null);
  React.useEffect(() => {
    if (preset || !clientId) return;
    let live = true;
    callAction(() => listClientMedia(clientId)).then((res) => {
      if (live) setLoaded({ clientId, files: res.ok ? res.data : null, error: res.ok ? null : res.error });
    });
    return () => {
      live = false;
    };
  }, [clientId, preset]);
  const current = loaded?.clientId === clientId ? loaded : null;
  const files = preset ?? current?.files ?? null;
  const loadError = current?.error ?? null;

  return (
    <fieldset className="flex flex-col gap-1.5" aria-invalid={!!error}>
      <legend className="mb-1.5 text-[13px] font-medium">Files to review {value.length > 0 && <span className="tabular font-normal text-muted">· {value.length} selected</span>}</legend>
      {!clientId ? (
        <p className="text-[13px] text-subtle">Choose a project first.</p>
      ) : loadError ? (
        <p className="text-[13px] text-danger">{loadError}</p>
      ) : files === null ? (
        <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 className="size-3.5 animate-spin" /> Loading files…</p>
      ) : files.length === 0 ? (
        <p className="text-[13px] text-subtle">This client has no files yet. Upload them in the Media Library.</p>
      ) : (
        <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {files.map((f) => {
            const checked = value.includes(f.id);
            return (
              <li key={f.id}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px] hover:bg-surface-2">
                  <input type="checkbox" className="size-4 accent-[var(--color-gold)]" checked={checked}
                    onChange={() => onChange(checked ? value.filter((x) => x !== f.id) : [...value, f.id])} />
                  <span className="truncate">{f.title}</span>
                  <span className="ml-auto text-xs text-subtle capitalize">{f.kind}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

export function SubmitApprovalDialog({
  open, onOpenChange, options, contentOptions, assets, fixedClientId, defaults, onSubmitted,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  options: StudioOptions;
  contentOptions: { id: string; title: string; client_id: string }[];
  /** Files chosen beforehand (media library selection). Without it, a picker is shown. */
  assets?: PickAsset[];
  fixedClientId?: string;
  defaults?: Partial<SubmitApprovalInput>;
  onSubmitted?: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <SubmitForm options={options} contentOptions={contentOptions} assets={assets} fixedClientId={fixedClientId} defaults={defaults}
          onDone={(id) => { onOpenChange(false); if (id) onSubmitted?.(id); }} />
      )}
    </Dialog>
  );
}

function SubmitForm({ options, contentOptions, assets, fixedClientId, defaults, onDone }: {
  options: StudioOptions;
  contentOptions: { id: string; title: string; client_id: string }[];
  assets?: PickAsset[];
  fixedClientId?: string;
  defaults?: Partial<SubmitApprovalInput>;
  onDone: (id?: string) => void;
}) {
  const router = useRouter();
  const projects = fixedClientId ? options.projects.filter((p) => p.client_id === fixedClientId) : options.projects;
  const clientName = React.useMemo(() => new Map(options.clients.map((c) => [c.id, c.name])), [options.clients]);
  const form = useForm<SubmitApprovalInput>({
    resolver: zodResolver(submitApprovalSchema) as never,
    defaultValues: {
      projectId: defaults?.projectId ?? (projects.length === 1 ? projects[0].id : ""),
      title: defaults?.title ?? "",
      description: "",
      audience: defaults?.audience ?? "client",
      dueDate: "",
      deliverableId: "",
      contentItemId: defaults?.contentItemId ?? "",
      note: "",
      assetIds: assets?.map((a) => a.id) ?? [],
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => submitApproval(v), (data) => {
    onDone(data.id);
    router.push(`/studio/approvals/${data.id}`);
  });
  const e = form.formState.errors;
  const projectId = useWatch({ control: form.control, name: "projectId" });
  const assetIds = useWatch({ control: form.control, name: "assetIds" });
  const project = options.projects.find((p) => p.id === projectId);
  const clientId = fixedClientId ?? project?.client_id ?? null;
  const deliverables = options.deliverables.filter((d) => d.project_id === projectId);
  const content = contentOptions.filter((c) => c.client_id === clientId);

  React.useEffect(() => {
    // Linked items must belong to the chosen project / client.
    const d = form.getValues("deliverableId");
    if (d && !deliverables.some((x) => x.id === d)) form.setValue("deliverableId", "");
    const c = form.getValues("contentItemId");
    if (c && clientId && !content.some((x) => x.id === c)) form.setValue("contentItemId", "");
    if (!assets) form.setValue("assetIds", []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, projectId]);

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Send for approval</DialogTitle>
          <DialogDescription>
            Client reviews appear in the client&apos;s portal. Internal reviews are only visible to the team.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="ap-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus placeholder="e.g. Winter lookbook — final selects" {...form.register("title")} />
          </FormField>
          <FormField id="ap-project" label="Project" error={e.projectId?.message} required>
            <NativeSelect {...form.register("projectId")}>
              <option value="">Choose a project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{fixedClientId ? "" : ` · ${clientName.get(p.client_id) ?? ""}`}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ap-audience" label="Reviewer" error={e.audience?.message}>
            <NativeSelect {...form.register("audience")}>
              <option value="client">Client (portal)</option>
              <option value="internal">Internal (approvers on the team)</option>
            </NativeSelect>
          </FormField>
          <FormField id="ap-deliverable" label="Deliverable" error={e.deliverableId?.message} hint="Moves to In review, then Approved">
            <NativeSelect disabled={deliverables.length === 0} {...form.register("deliverableId")}>
              <option value="">None</option>
              {deliverables.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ap-content" label="Content item" error={e.contentItemId?.message} hint="Caption and schedule are reviewed too">
            <NativeSelect disabled={!clientId || content.length === 0} {...form.register("contentItemId")}>
              <option value="">None</option>
              {content.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ap-due" label="Review by" error={e.dueDate?.message}>
            <Input type="date" {...form.register("dueDate")} />
          </FormField>
          <FormField id="ap-desc" label="What to review" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={2} placeholder="Context for the reviewer" {...form.register("description")} />
          </FormField>
          <FormField id="ap-note" label="Note for this round" error={e.note?.message} className="sm:col-span-2">
            <Input placeholder="e.g. First pass, colour not final" {...form.register("note")} />
          </FormField>
          <div className="sm:col-span-2">
            {assets ? (
              <div>
                <p className="mb-1.5 text-[13px] font-medium">Files to review <span className="tabular font-normal text-muted">· {assets.length}</span></p>
                <ul className="flex flex-wrap gap-1.5">
                  {assets.map((a) => <li key={a.id} className="max-w-60 truncate rounded-sm bg-surface-3 px-2 py-0.5 text-xs">{a.title}</li>)}
                </ul>
                {e.assetIds?.message && <p role="alert" className="mt-1 text-xs text-danger">{e.assetIds.message}</p>}
              </div>
            ) : (
              <AssetPicker clientId={clientId} value={assetIds ?? []} error={e.assetIds?.message}
                onChange={(ids) => form.setValue("assetIds", ids, { shouldValidate: form.formState.isSubmitted })} />
            )}
          </div>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onDone()}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Send /> Send for approval</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function NewApprovalButton({ options, contentOptions, defaults, autoOpen = false }: {
  options: StudioOptions;
  contentOptions: { id: string; title: string; client_id: string }[];
  defaults?: Partial<SubmitApprovalInput>;
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(autoOpen);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Send /> New approval request</Button>
      <SubmitApprovalDialog open={open} options={options} contentOptions={contentOptions} defaults={defaults}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o && autoOpen) router.replace("/studio/approvals", { scroll: false });
        }} />
    </>
  );
}

export function ResubmitButton({ requestId, clientId, hasContent }: { requestId: string; clientId: string; hasContent: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><RotateCcw /> Submit revision</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <ResubmitForm requestId={requestId} clientId={clientId} hasContent={hasContent} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function ResubmitForm({ requestId, clientId, hasContent, onDone }: { requestId: string; clientId: string; hasContent: boolean; onDone: () => void }) {
  const form = useForm<ResubmitInput>({
    resolver: zodResolver(resubmitSchema.refine((v) => hasContent || v.assetIds.length > 0, { message: "Select the revised files", path: ["assetIds"] })) as never,
    defaultValues: { note: "", assetIds: [] },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => resubmitApproval(requestId, v), () => onDone());
  const assetIds = useWatch({ control: form.control, name: "assetIds" });
  const e = form.formState.errors;
  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Submit a revision</DialogTitle>
          <DialogDescription>Starts a new round. Earlier rounds and comments stay in the history.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <FormField id="rs-note" label="What changed" error={e.note?.message}>
            <Textarea rows={3} autoFocus placeholder="e.g. Warmer grade, logo moved to the top right" {...form.register("note")} />
          </FormField>
          <AssetPicker clientId={clientId} value={assetIds ?? []} error={e.assetIds?.message}
            onChange={(ids) => form.setValue("assetIds", ids, { shouldValidate: form.formState.isSubmitted })} />
          <ServerError message={serverError} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Send /> Submit revision</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

const KIND_LABEL: Record<string, string> = { approved: "Approve", changes_requested: "Request changes", rejected: "Reject" };

/**
 * Comment / decide. `canDecide` is true for reviewers (and the client on its own
 * requests) while a round is open; the database re-checks every rule.
 */
export function DecisionPanel({ requestId, canDecide, canInternal, isClient, recordForClient }: {
  requestId: string;
  canDecide: boolean;
  canInternal: boolean;
  isClient: boolean;
  recordForClient: boolean;
}) {
  const [kind, setKind] = React.useState<DecisionInput["kind"]>("comment");
  const form = useForm<DecisionInput>({
    resolver: zodResolver(decisionSchema) as never,
    defaultValues: { kind: "comment", comment: "", internal: false },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => decideApproval(requestId, v), () => {
    form.reset({ kind: "comment", comment: "", internal: false });
    setKind("comment");
  });
  const e = form.formState.errors;
  const internal = useWatch({ control: form.control, name: "internal" });

  function choose(k: DecisionInput["kind"]) {
    setKind(k);
    form.setValue("kind", k);
    if (k !== "comment") form.setValue("internal", false);
    form.clearErrors();
  }

  const label = kind === "comment" ? (internal ? "Add internal note" : "Add comment") : KIND_LABEL[kind];
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {canDecide && (
        <div role="radiogroup" aria-label="Your response" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {([
            { k: "comment", icon: MessageSquare, label: "Comment" },
            { k: "approved", icon: CheckCircle2, label: "Approve" },
            { k: "changes_requested", icon: RotateCcw, label: "Changes" },
            { k: "rejected", icon: XCircle, label: "Reject" },
          ] as const).map((o) => (
            <button key={o.k} type="button" role="radio" aria-checked={kind === o.k} onClick={() => choose(o.k)}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[13px] font-medium transition-colors",
                kind === o.k
                  ? o.k === "approved" ? "border-success bg-success-soft text-success"
                    : o.k === "rejected" ? "border-danger bg-danger-soft text-danger"
                    : o.k === "changes_requested" ? "border-warning bg-warning-soft text-warning"
                    : "border-gold bg-gold-soft text-gold"
                  : "border-border text-muted hover:text-foreground",
              )}>
              <o.icon className="size-3.5 shrink-0" aria-hidden /> {o.label}
            </button>
          ))}
        </div>
      )}
      <FormField id="dc-comment" label={kind === "comment" ? "Comment" : kind === "approved" ? "Comment (optional)" : "What needs to change"}
        error={e.comment?.message} required={kind !== "approved"}>
        <Textarea rows={3} {...form.register("comment")}
          placeholder={kind === "approved" ? "Anything to add?" : kind === "comment" ? "Write a comment" : "Be specific so the team can act on it"} />
      </FormField>
      {kind === "comment" && canInternal && !isClient && (
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" className="size-4 accent-[var(--color-gold)]" {...form.register("internal")} />
          Internal note (hidden from the client)
        </label>
      )}
      {kind !== "comment" && recordForClient && !isClient && (
        <p className="text-xs text-muted">You are recording this decision on the client&apos;s behalf. It is labelled that way in the history.</p>
      )}
      <ServerError message={serverError} />
      <div className="flex justify-end">
        <Button type="submit" size="sm" loading={form.formState.isSubmitting}
          variant={kind === "rejected" ? "danger" : "primary"}>
          {kind === "approved" ? <Check /> : kind === "comment" ? <MessageSquare /> : null} {label}
        </Button>
      </div>
    </form>
  );
}

export function WithdrawButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Undo2 /> Withdraw</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Withdraw this request?"
        description="Reviewers can no longer respond. The history is kept."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          const res = await callAction(() => withdrawApproval(requestId));
          if (!res.ok) throw new ActionError(res.error);
          toast.success(res.message ?? "Withdrawn.");
          router.refresh();
        }} />
    </>
  );
}
