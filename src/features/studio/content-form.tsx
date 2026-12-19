"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ExternalLink, MoreHorizontal, Pencil, Plus, Save, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { humanize } from "@/lib/utils";
import {
  CONTENT_PLATFORMS, CONTENT_TYPES, contentSchema, platformLabel, selectableContentStatuses, type ContentInput,
} from "./schema";
import { deleteContent, saveContent, setContentStatus } from "./actions";
import type { StudioOptions } from "./queries";

export type EditableContent = {
  id: string;
  title: string;
  client_id: string;
  project_id: string | null;
  platform: string;
  content_type: string;
  publish_date: string;
  publish_time: string | null;
  caption: string | null;
  assignee_id: string | null;
  status: string;
  published_url: string | null;
  notes: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  assignee: { id: string; full_name: string } | null;
};

type Defaults = Partial<Pick<ContentInput, "publishDate" | "clientId">>;

export function ContentDialog({
  open, onOpenChange, item, options, canReview, defaults,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item?: EditableContent;
  options: StudioOptions;
  canReview: boolean;
  defaults?: Defaults;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <ContentForm item={item} options={options} canReview={canReview} defaults={defaults} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function ContentForm({ item, options, canReview, defaults, onDone }: {
  item?: EditableContent; options: StudioOptions; canReview: boolean; defaults?: Defaults; onDone: () => void;
}) {
  const clients = React.useMemo(() => {
    const list = [...options.clients];
    if (item?.client && !list.some((c) => c.id === item.client!.id)) list.unshift(item.client);
    return list;
  }, [options.clients, item]);
  const members = React.useMemo(() => {
    const list = [...options.members];
    if (item?.assignee && !list.some((m) => m.id === item.assignee!.id)) list.unshift({ id: item.assignee.id, name: `${item.assignee.full_name} (inactive)` });
    return list;
  }, [options.members, item]);

  const form = useForm<ContentInput>({
    resolver: zodResolver(contentSchema) as never,
    defaultValues: {
      title: item?.title ?? "",
      clientId: item?.client_id ?? defaults?.clientId ?? "",
      projectId: item?.project_id ?? "",
      platform: (item?.platform as ContentInput["platform"]) ?? "instagram",
      contentType: (item?.content_type as ContentInput["contentType"]) ?? "post",
      publishDate: item?.publish_date ?? defaults?.publishDate ?? "",
      publishTime: item?.publish_time?.slice(0, 5) ?? "",
      status: (item?.status as ContentInput["status"]) ?? "idea",
      assigneeId: item?.assignee_id ?? "",
      caption: item?.caption ?? "",
      publishedUrl: item?.published_url ?? "",
      notes: item?.notes ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => saveContent(item?.id ?? null, v), () => onDone());
  const e = form.formState.errors;
  const clientId = useWatch({ control: form.control, name: "clientId" });
  const status = useWatch({ control: form.control, name: "status" });
  const caption = useWatch({ control: form.control, name: "caption" }) ?? "";
  const projects = React.useMemo(() => {
    const list = options.projects.filter((p) => p.client_id === clientId);
    if (item?.project && item.client_id === clientId && !list.some((p) => p.id === item.project!.id)) list.unshift({ ...item.project, client_id: item.client_id });
    return list;
  }, [options.projects, clientId, item]);

  React.useEffect(() => {
    const current = form.getValues("projectId");
    if (current && !projects.some((p) => p.id === current)) form.setValue("projectId", "");
  }, [projects, form]);

  return (
    <DialogContent className="max-w-2xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{item ? "Edit content" : "Plan content"}</DialogTitle>
          <DialogDescription>
            {canReview ? "Plan a post, reel or article for a client." : "Plan a post, reel or article. Send it for approval to mark it approved."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="cf-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus placeholder="e.g. Winter collection teaser" {...form.register("title")} />
          </FormField>
          <FormField id="cf-client" label="Client" error={e.clientId?.message} required>
            <NativeSelect {...form.register("clientId")}>
              <option value="">Choose a client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-project" label="Project or campaign" error={e.projectId?.message} hint={!clientId ? "Choose a client first" : undefined}>
            <NativeSelect disabled={!clientId} {...form.register("projectId")}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-platform" label="Platform" error={e.platform?.message} required>
            <NativeSelect {...form.register("platform")}>
              {CONTENT_PLATFORMS.map((p) => <option key={p} value={p}>{platformLabel(p)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-type" label="Content type" error={e.contentType?.message} required>
            <NativeSelect {...form.register("contentType")}>
              {CONTENT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-date" label="Publish date" error={e.publishDate?.message} required>
            <Input type="date" {...form.register("publishDate")} />
          </FormField>
          <FormField id="cf-time" label="Publish time" error={e.publishTime?.message} hint="Optional, in the agency's time zone">
            <Input type="time" {...form.register("publishTime")} />
          </FormField>
          <FormField id="cf-status" label="Status" error={e.status?.message}>
            <NativeSelect {...form.register("status")}>
              {selectableContentStatuses(canReview, item?.status).map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-assignee" label="Creator" error={e.assigneeId?.message}>
            <NativeSelect {...form.register("assigneeId")}>
              <option value="">Unassigned</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="cf-caption" label="Caption" error={e.caption?.message} hint={`${caption.length} / 5000`} className="sm:col-span-2">
            <Textarea rows={5} {...form.register("caption")} />
          </FormField>
          {(status === "published" || item?.published_url) && (
            <FormField id="cf-url" label="Published link" error={e.publishedUrl?.message} className="sm:col-span-2">
              <Input type="url" placeholder="https://" {...form.register("publishedUrl")} />
            </FormField>
          )}
          <FormField id="cf-notes" label="Internal notes" error={e.notes?.message} hint="Never shown to the client" className="sm:col-span-2">
            <Textarea rows={2} {...form.register("notes")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{item ? <><Save /> Save changes</> : <><Plus /> Add to plan</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function NewContentButton({ options, canReview, defaults, label = "Plan content", variant = "primary" }: {
  options: StudioOptions; canReview: boolean; defaults?: Defaults; label?: string; variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <ContentDialog open={open} onOpenChange={setOpen} options={options} canReview={canReview} defaults={defaults} />
    </>
  );
}

export function ContentStatusSelect({ id, status, title, canReview }: { id: string; status: string; title: string; canReview: boolean }) {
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
      className="h-7 w-40 text-xs"
      value={value}
      disabled={busy !== null}
      onChange={async (ev) => {
        const next = ev.target.value;
        setValue(next);
        const res = await run("status", () => setContentStatus(id, next));
        if (!res.ok) setValue(status);
      }}
    >
      {selectableContentStatuses(canReview, status).map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
    </NativeSelect>
  );
}

export function ContentActions({ item, options, canReview }: { item: EditableContent; options: StudioOptions; canReview: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  async function remove() {
    const res = await callAction(() => deleteContent(item.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Deleted.");
    router.refresh();
  }
  const canSend = item.project_id && ["idea", "drafting", "changes_requested"].includes(item.status);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${item.title}`}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> Edit</DropdownMenuItem>
          {canSend && (
            <DropdownMenuItem onSelect={() => router.push(`/studio/approvals?new=1&content=${item.id}`)}><Send /> Send for approval</DropdownMenuItem>
          )}
          {item.published_url && (
            <DropdownMenuItem asChild><a href={item.published_url} target="_blank" rel="noopener noreferrer"><ExternalLink /> Open published post</a></DropdownMenuItem>
          )}
          <DropdownMenuItem className="text-danger" onSelect={() => setConfirm(true)}><Trash2 className="text-danger!" /> Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ContentDialog open={editing} onOpenChange={setEditing} item={item} options={options} canReview={canReview} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${item.title}”?`}
        description="The content item is removed from the plan. Approval requests linked to it are kept."
        confirmLabel="Delete"
        onConfirm={remove}
      />
    </>
  );
}

/** Opens the content dialog from the URL (?item=… to edit, ?new=yyyy-MM-dd to plan on a day) and clears it on close. */
export function ContentFromUrl({ item, newDate, options, canReview }: {
  item?: EditableContent; newDate?: string; options: StudioOptions; canReview: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(true);
  function close(o: boolean) {
    setOpen(o);
    if (!o) {
      const url = new URL(window.location.href);
      url.searchParams.delete("item");
      url.searchParams.delete("new");
      router.replace(`${url.pathname}${url.search}`, { scroll: false });
    }
  }
  return (
    <ContentDialog open={open} onOpenChange={close} item={item} options={options} canReview={canReview}
      defaults={newDate ? { publishDate: newDate } : undefined} />
  );
}
