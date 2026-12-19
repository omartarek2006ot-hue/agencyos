"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import {
  Check, Download, FileText, Film, Image as ImageIcon, Loader2, Music, Save, Send, Trash2, Upload, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { createClient } from "@/lib/supabase/client";
import { callAction, ActionError } from "@/lib/call-action";
import { formatBytes, safeFileName } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { MAX_MEDIA_BYTES, MEDIA_ACCEPT, MEDIA_TYPES, mediaMetaSchema, type MediaMetaInput } from "./schema";
import { MEDIA_BUCKET } from "./constants";
import { deleteMedia, getMediaUrls, registerMedia, updateMedia } from "./actions";
import type { StudioOptions } from "./queries";
import { SubmitApprovalDialog } from "./approval-forms";

export type MediaCard = {
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  kind: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  created_at_label: string;
  client_id: string;
  client_name: string;
  project_id: string | null;
  project_name: string | null;
  uploader: string | null;
  in_review: boolean;
  thumb: string | null;
};

export function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = kind === "image" ? ImageIcon : kind === "video" ? Film : kind === "audio" ? Music : FileText;
  return <Icon className={className} aria-hidden />;
}

export function durationLabel(seconds: number | null) {
  if (seconds == null) return null;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Grid with selection
// ---------------------------------------------------------------------------
export function MediaGrid({
  items, canWrite, options, assetHrefs, contentOptions,
}: {
  items: MediaCard[];
  canWrite: boolean;
  options: StudioOptions;
  /** Preview link per asset id (keeps the current filters). */
  assetHrefs: Record<string, string>;
  contentOptions: { id: string; title: string; client_id: string }[];
}) {
  const [selected, setSelected] = React.useState<string[]>([]);
  const [sending, setSending] = React.useState(false);
  const chosen = items.filter((i) => selected.includes(i.id));
  const clients = new Set(chosen.map((i) => i.client_id));
  const oneClient = clients.size === 1 ? chosen[0] : null;

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  return (
    <div className="flex flex-col gap-3">
      {canWrite && selected.length > 0 && (
        <div role="region" aria-label="Selection" className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-gold/40 bg-surface-2 px-3 py-2">
          <p className="text-[13px]">
            <span className="tabular font-medium">{selected.length}</span> selected
            {clients.size > 1 && <span className="ml-2 text-warning">Files from different clients can&apos;t go in one approval.</span>}
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}><X /> Clear</Button>
            <Button size="sm" disabled={!oneClient || selected.length > 30} onClick={() => setSending(true)}><Send /> Send for approval</Button>
          </div>
        </div>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
        {items.map((m) => {
          const isSelected = selected.includes(m.id);
          return (
            <li key={m.id} className={cn("group relative flex flex-col overflow-hidden rounded-md border bg-surface", isSelected ? "border-gold" : "border-border")}>
              <Link href={assetHrefs[m.id]} scroll={false} className="block focus-visible:outline-none" aria-label={`Preview ${m.title}`}>
                <div className="relative flex aspect-[4/3] items-center justify-center bg-surface-2">
                  {m.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.thumb} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <KindIcon kind={m.kind} className="size-8 text-subtle" />
                  )}
                  {m.kind === "video" && m.duration_seconds != null && (
                    <span className="tabular absolute right-1.5 bottom-1.5 rounded-sm bg-black/70 px-1 text-[11px] text-white">{durationLabel(m.duration_seconds)}</span>
                  )}
                </div>
              </Link>
              {canWrite && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected}
                  aria-label={`Select ${m.title}`}
                  onClick={() => toggle(m.id)}
                  className={cn(
                    "absolute top-1.5 left-1.5 flex size-6 items-center justify-center rounded border transition-opacity focus-visible:opacity-100",
                    isSelected ? "border-gold bg-gold text-[#17140e]" : "border-white/60 bg-black/50 text-transparent opacity-0 group-hover:opacity-100",
                  )}
                >
                  <Check className="size-3.5" />
                </button>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
                <p className="truncate text-[13px] font-medium" title={m.title}>{m.title}</p>
                <p className="truncate text-xs text-muted">{m.client_name}{m.project_name ? ` · ${m.project_name}` : ""}</p>
                <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
                  <span className="tabular text-[11px] text-subtle">{formatBytes(m.size_bytes)}</span>
                  {m.in_review && <Badge tone="gold">In approvals</Badge>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {oneClient && (
        <SubmitApprovalDialog
          open={sending}
          onOpenChange={(o) => {
            setSending(o);
          }}
          onSubmitted={() => setSelected([])}
          options={options}
          contentOptions={contentOptions}
          fixedClientId={oneClient.client_id}
          assets={chosen.map((c) => ({ id: c.id, title: c.title, kind: c.kind }))}
          defaults={{ projectId: chosen.find((c) => c.project_id)?.project_id ?? "" }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------
async function probe(file: File): Promise<{ width?: number; height?: number; duration?: number }> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth || undefined, height: img.naturalHeight || undefined };
    }
    if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
      const el = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
      el.preload = "metadata";
      el.src = url;
      await new Promise<void>((resolve, reject) => {
        el.onloadedmetadata = () => resolve();
        el.onerror = () => reject(new Error("unreadable"));
        setTimeout(() => reject(new Error("timeout")), 8000);
      });
      const v = el as HTMLVideoElement;
      return {
        duration: Number.isFinite(el.duration) ? el.duration : undefined,
        width: "videoWidth" in v && v.videoWidth ? v.videoWidth : undefined,
        height: "videoHeight" in v && v.videoHeight ? v.videoHeight : undefined,
      };
    }
  } catch {
    // Dimensions are optional; the upload continues without them.
  } finally {
    URL.revokeObjectURL(url);
  }
  return {};
}

function titleFrom(name: string) {
  return name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 160) || "Untitled";
}

export function UploadMediaButton({ organizationId, options, defaults }: {
  organizationId: string; options: StudioOptions; defaults?: { clientId?: string; projectId?: string };
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Upload /> Upload files</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <UploadForm organizationId={organizationId} options={options} defaults={defaults} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function UploadForm({ organizationId, options, defaults, onDone }: {
  organizationId: string; options: StudioOptions; defaults?: { clientId?: string; projectId?: string }; onDone: () => void;
}) {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [clientId, setClientId] = React.useState(defaults?.clientId ?? "");
  const [projectId, setProjectId] = React.useState(defaults?.projectId ?? "");
  const [tags, setTags] = React.useState("");
  const [files, setFiles] = React.useState<File[]>([]);
  const [errors, setErrors] = React.useState<{ client?: string; files?: string; tags?: string }>({});
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const projects = options.projects.filter((p) => p.client_id === clientId);

  function pick(list: FileList | null) {
    if (!list) return;
    const next = Array.from(list);
    const bad = next.filter((f) => !(MEDIA_TYPES as readonly string[]).includes(f.type));
    const big = next.filter((f) => f.size > MAX_MEDIA_BYTES);
    const empty = next.filter((f) => f.size === 0);
    bad.forEach((f) => toast.error(`“${f.name}” is not a supported file type.`));
    big.forEach((f) => toast.error(`“${f.name}” is larger than ${formatBytes(MAX_MEDIA_BYTES)}.`));
    empty.forEach((f) => toast.error(`“${f.name}” is empty.`));
    const ok = next.filter((f) => !bad.includes(f) && !big.includes(f) && !empty.includes(f));
    setFiles((cur) => [...cur, ...ok].slice(0, 20));
    if (inputRef.current) inputRef.current.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const tagList = Array.from(new Set(tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)));
    const errs: typeof errors = {};
    if (!clientId) errs.client = "Choose a client";
    if (files.length === 0) errs.files = "Choose at least one file";
    if (tagList.length > 20 || tagList.some((t) => t.length > 40)) errs.tags = "Up to 20 tags of 40 characters";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const supabase = createClient();
    setProgress({ done: 0, total: files.length });
    let uploaded = 0;
    for (const file of files) {
      const meta = await probe(file);
      const path = `${organizationId}/media/${clientId}/${crypto.randomUUID()}/${safeFileName(file.name)}`;
      const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) {
        toast.error(`Could not upload “${file.name}”: ${/row-level security|unauthorized|403/i.test(error.message) ? "permission denied" : error.message}`);
      } else {
        const res = await callAction(() => registerMedia({
          clientId, projectId: projectId || undefined, path, title: titleFrom(file.name), fileName: file.name.slice(0, 255),
          mimeType: file.type as (typeof MEDIA_TYPES)[number], size: file.size, ...meta, tags: tagList,
        }));
        if (res.ok) uploaded++;
        else toast.error(res.error);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setProgress(null);
    if (uploaded) {
      toast.success(uploaded === 1 ? "File uploaded." : `${uploaded} files uploaded.`);
      router.refresh();
      onDone();
    }
  }

  const busy = progress !== null;
  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Upload to the media library</DialogTitle>
          <DialogDescription>Images, videos, audio and PDFs up to {formatBytes(MAX_MEDIA_BYTES)} each. Files are private to the team until sent for approval.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="mu-client" label="Client" error={errors.client} required>
            <NativeSelect value={clientId} disabled={busy} onChange={(e) => { setClientId(e.target.value); setProjectId(""); }}>
              <option value="">Choose a client</option>
              {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="mu-project" label="Project" hint={!clientId ? "Choose a client first" : undefined}>
            <NativeSelect value={projectId} disabled={busy || !clientId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="mu-tags" label="Tags" error={errors.tags} hint="Comma separated, e.g. hero, winter" className="sm:col-span-2">
            <Input value={tags} disabled={busy} onChange={(e) => setTags(e.target.value)} />
          </FormField>
          <div className="sm:col-span-2">
            <FormField id="mu-files" label="Files" error={errors.files} required>
              <div
                className={cn("flex flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-6 text-center", errors.files ? "border-danger" : "border-border-strong")}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); if (!busy) pick(e.dataTransfer.files); }}
              >
                <Upload className="size-5 text-muted" aria-hidden />
                <p className="text-[13px] text-muted">Drag files here or</p>
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>Choose files</Button>
                <input ref={inputRef} id="mu-files" type="file" multiple accept={MEDIA_ACCEPT} className="sr-only" onChange={(e) => pick(e.target.files)} />
              </div>
            </FormField>
            {files.length > 0 && (
              <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[13px]">
                    <span className="truncate">{f.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="tabular text-xs text-subtle">{formatBytes(f.size)}</span>
                      {!busy && (
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}><X /></Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          {progress && <p className="mr-auto flex items-center gap-2 text-xs text-muted" role="status"><Loader2 className="size-3.5 animate-spin" /> Uploading {progress.done + 1 > progress.total ? progress.total : progress.done + 1} of {progress.total}</p>}
          <Button type="button" variant="secondary" onClick={onDone} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy}><Upload /> Upload {files.length > 1 ? `${files.length} files` : ""}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

// ---------------------------------------------------------------------------
// Preview / details
// ---------------------------------------------------------------------------
export function AssetPreview({ kind, url, title, mime }: { kind: string; url: string | null; title: string; mime: string }) {
  if (!url) {
    return <div className="flex aspect-video items-center justify-center rounded-md bg-surface-2 text-sm text-muted">Preview unavailable</div>;
  }
  if (kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={title} className="mx-auto max-h-[60vh] w-auto rounded-md object-contain" />;
  }
  if (kind === "video") {
    return <video src={url} controls preload="metadata" className="mx-auto max-h-[60vh] w-full rounded-md bg-black" aria-label={title} />;
  }
  if (kind === "audio") {
    return <audio src={url} controls className="w-full" aria-label={title} />;
  }
  if (mime === "application/pdf") {
    return (
      <div className="flex flex-col items-center gap-2 rounded-md bg-surface-2 p-8 text-center">
        <FileText className="size-8 text-muted" aria-hidden />
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm text-gold hover:underline">Open the PDF in a new tab</a>
      </div>
    );
  }
  return null;
}

export function DownloadAssetButton({ id, label = "Download" }: { id: string; label?: string }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      const res = await callAction(() => getMediaUrls([id], true));
      setBusy(false);
      if (!res.ok || !res.data[id]) toast.error(res.ok ? "Could not prepare the download." : res.error);
      else window.location.assign(res.data[id]);
    }}><Download /> {label}</Button>
  );
}

export function AssetDialog({ asset, previewUrl, canWrite, options }: {
  asset: MediaCard; previewUrl: string | null; canWrite: boolean; options: StudioOptions;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(true);
  const [confirm, setConfirm] = React.useState(false);
  function close() {
    setOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("asset");
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }
  const form = useForm<MediaMetaInput>({
    resolver: zodResolver(mediaMetaSchema) as never,
    defaultValues: { title: asset.title, projectId: asset.project_id ?? "", description: asset.description ?? "", tags: asset.tags.join(", ") },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => updateMedia(asset.id, v));
  const e = form.formState.errors;
  const projects = options.projects.filter((p) => p.client_id === asset.client_id);
  if (asset.project_id && asset.project_name && !projects.some((p) => p.id === asset.project_id)) {
    projects.unshift({ id: asset.project_id, name: asset.project_name, client_id: asset.client_id });
  }
  async function remove() {
    const res = await callAction(() => deleteMedia(asset.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Deleted.");
    close();
    router.refresh();
  }
  const facts = [
    asset.file_name,
    formatBytes(asset.size_bytes),
    asset.width && asset.height ? `${asset.width} × ${asset.height}` : null,
    durationLabel(asset.duration_seconds),
    asset.mime_type,
  ].filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{asset.title}</DialogTitle>
          <DialogDescription>{asset.client_name}{asset.project_name ? ` · ${asset.project_name}` : ""} · uploaded {asset.created_at_label}{asset.uploader ? ` by ${asset.uploader}` : ""}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            <AssetPreview kind={asset.kind} url={previewUrl} title={asset.title} mime={asset.mime_type} />
            <p className="text-xs break-all text-subtle">{facts.join(" · ")}</p>
            {asset.in_review && <p className="text-xs text-gold">This file is part of an approval, so it can&apos;t be deleted.</p>}
          </div>
          {canWrite ? (
            <form id="asset-form" onSubmit={submit} noValidate className="flex flex-col gap-3">
              <FormField id="ma-title" label="Title" error={e.title?.message} required>
                <Input {...form.register("title")} />
              </FormField>
              <FormField id="ma-project" label="Project" error={e.projectId?.message}>
                <NativeSelect {...form.register("projectId")}>
                  <option value="">None</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </NativeSelect>
              </FormField>
              <FormField id="ma-tags" label="Tags" error={e.tags?.message} hint="Comma separated">
                <Input {...form.register("tags")} />
              </FormField>
              <FormField id="ma-desc" label="Description" error={e.description?.message}>
                <Textarea rows={3} {...form.register("description")} />
              </FormField>
              <ServerError message={serverError} />
            </form>
          ) : (
            <dl className="flex flex-col gap-3 text-[13px]">
              <div><dt className="text-xs text-muted">Tags</dt><dd>{asset.tags.length ? asset.tags.join(", ") : <span className="text-subtle">None</span>}</dd></div>
              <div><dt className="text-xs text-muted">Description</dt><dd className="whitespace-pre-wrap">{asset.description ?? <span className="text-subtle">None</span>}</dd></div>
            </dl>
          )}
        </DialogBody>
        <DialogFooter>
          {canWrite && !asset.in_review && (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={() => setConfirm(true)}><Trash2 /> Delete</Button>
          )}
          <DownloadAssetButton id={asset.id} />
          {canWrite && <Button type="submit" form="asset-form" loading={form.formState.isSubmitting}><Save /> Save details</Button>}
        </DialogFooter>
      </DialogContent>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Delete “${asset.title}”?`}
        description="The file is removed from storage permanently." confirmLabel="Delete file" onConfirm={remove} />
    </Dialog>
  );
}
