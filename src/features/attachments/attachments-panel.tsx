"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, FileText, Image as ImageIcon, Loader2, Paperclip, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { createClient } from "@/lib/supabase/client";
import { callAction, ActionError } from "@/lib/call-action";
import { formatInTz } from "@/lib/tz";
import { ATTACHMENTS_BUCKET, MAX_ATTACHMENT_BYTES, formatBytes, safeFileName } from "@/lib/storage";
import { deleteAttachment, getAttachmentUrl, registerAttachment, type AttachmentEntity } from "./actions";

export type AttachmentItem = {
  id: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number;
  created_at: string;
  uploader: string | null;
};

const MODULE: Record<AttachmentEntity, string> = { client: "clients", project: "projects", task: "tasks" };

export function AttachmentsPanel({
  entity,
  entityId,
  organizationId,
  items,
  canWrite,
  timeZone,
}: {
  entity: AttachmentEntity;
  entityId: string;
  organizationId: string;
  items: AttachmentItem[];
  canWrite: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState<string[]>([]);
  const [downloading, setDownloading] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    const tooBig = list.filter((f) => f.size > MAX_ATTACHMENT_BYTES);
    tooBig.forEach((f) => toast.error(`“${f.name}” is larger than ${formatBytes(MAX_ATTACHMENT_BYTES)}.`));
    const ok = list.filter((f) => f.size <= MAX_ATTACHMENT_BYTES && f.size > 0);
    if (ok.length === 0) return;
    const supabase = createClient();
    setUploading(ok.map((f) => f.name));
    let uploaded = 0;
    for (const file of ok) {
      const path = `${organizationId}/${MODULE[entity]}/${entityId}/${crypto.randomUUID()}/${safeFileName(file.name)}`;
      const { error } = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(path, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });
      if (error) {
        toast.error(`Could not upload “${file.name}”: ${/row-level security|unauthorized|403/i.test(error.message) ? "permission denied" : error.message}`);
        continue;
      }
      const res = await callAction(() =>
        registerAttachment({ entity, entityId, path, fileName: file.name.slice(0, 255), mimeType: file.type || undefined, size: file.size }),
      );
      if (res.ok) uploaded++;
      else toast.error(res.error);
    }
    setUploading([]);
    if (uploaded) {
      toast.success(uploaded === 1 ? "File uploaded." : `${uploaded} files uploaded.`);
      router.refresh();
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  async function download(item: AttachmentItem) {
    setDownloading(item.id);
    const res = await callAction(() => getAttachmentUrl(item.id));
    setDownloading(null);
    if (!res.ok) return toast.error(res.error);
    window.location.assign(res.data.url);
  }

  async function remove(item: AttachmentItem) {
    const res = await callAction(() => deleteAttachment(item.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Deleted");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {canWrite && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void upload(e.dataTransfer.files); }}
          className={`flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-5 text-center transition-colors ${dragOver ? "border-gold bg-gold-soft" : "border-border-strong"}`}
        >
          {uploading.length ? (
            <p className="flex items-center gap-2 text-[13px] text-muted" role="status">
              <Loader2 className="size-4 animate-spin" /> Uploading {uploading.length === 1 ? `“${uploading[0]}”` : `${uploading.length} files`}…
            </p>
          ) : (
            <>
              <p className="text-[13px] text-muted">Drag files here, or</p>
              <Button type="button" variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
                <Upload /> Choose files
              </Button>
              <p className="text-xs text-subtle">Up to {formatBytes(MAX_ATTACHMENT_BYTES)} each. Files are private to your team.</p>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            aria-label="Upload files"
            onChange={(e) => e.target.files && void upload(e.target.files)}
          />
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState compact icon={Paperclip} title="No files yet" description={canWrite ? "Briefs, contracts, references and exports live here." : "Nothing has been shared here yet."} />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {items.map((f) => {
            const Icon = f.mime_type?.startsWith("image/") ? ImageIcon : FileText;
            return (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                <Icon className="size-4 shrink-0 text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{f.file_name}</p>
                  <p className="text-xs text-subtle">
                    {formatBytes(f.size_bytes)} · {f.uploader ?? "Unknown"} · {formatInTz(f.created_at, timeZone, "date")}
                  </p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={`Download ${f.file_name}`} onClick={() => download(f)} disabled={downloading === f.id}>
                  {downloading === f.id ? <Loader2 className="animate-spin" /> : <Download />}
                </Button>
                {canWrite && (
                  <ConfirmDialog
                    trigger={<Button variant="ghost" size="icon-sm" aria-label={`Delete ${f.file_name}`}><Trash2 /></Button>}
                    title={`Delete “${f.file_name}”?`}
                    description="The file is removed from storage. This cannot be undone."
                    confirmLabel="Delete file"
                    onConfirm={() => remove(f)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
