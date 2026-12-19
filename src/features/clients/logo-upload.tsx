"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createClient } from "@/lib/supabase/client";
import { callAction } from "@/lib/call-action";
import { BRAND_BUCKET, IMAGE_TYPES, MAX_IMAGE_BYTES, formatBytes } from "@/lib/storage";
import type { ActionResult } from "@/lib/actions";

/**
 * Image picker for logos and avatars. Uploads to the public brand-assets bucket
 * under `prefix` (Storage RLS checks the caller), then saves through `onSave`.
 */
export function ImageUpload({
  name,
  src,
  prefix,
  canEdit,
  size = 64,
  rounded = "rounded-lg",
  label,
  onSave,
}: {
  name: string;
  src: string | null;
  prefix: string;
  canEdit: boolean;
  size?: number;
  rounded?: string;
  label: string;
  onSave: (path: string | null) => Promise<ActionResult>;
}) {
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) return toast.error("Use a PNG, JPG, WebP or GIF image.");
    if (file.size > MAX_IMAGE_BYTES) return toast.error(`Images must be under ${formatBytes(MAX_IMAGE_BYTES)}.`);
    setBusy(true);
    const ext = file.type.split("/")[1].replace("jpeg", "jpg");
    const path = `${prefix}${crypto.randomUUID()}.${ext}`;
    const { error } = await createClient().storage.from(BRAND_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (error) {
      setBusy(false);
      return toast.error(`Upload failed: ${/row-level security|unauthorized|403/i.test(error.message) ? "permission denied" : error.message}`);
    }
    const res = await callAction(() => onSave(path));
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!res.ok) return toast.error(res.error);
    toast.success(res.message ?? "Image updated.");
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const res = await callAction(() => onSave(null));
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    toast.success(res.message ?? "Image removed.");
    router.refresh();
  }

  const avatar = <Avatar name={name} src={src} size={size} className={rounded} />;
  if (!canEdit) return avatar;
  return (
    <div className="relative shrink-0">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={`group relative block ${rounded} focus-visible:outline-2 focus-visible:outline-gold`} aria-label={label} disabled={busy}>
            {avatar}
            <span className={`absolute inset-0 flex items-center justify-center ${rounded} bg-black/55 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${busy ? "opacity-100" : ""}`}>
              {busy ? <Loader2 className="size-4 animate-spin text-white" /> : <Camera className="size-4 text-white" />}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => input.current?.click()}><Camera /> Upload image</DropdownMenuItem>
          {src && <DropdownMenuItem className="text-danger" onSelect={() => void remove()}><Trash2 className="text-danger!" /> Remove image</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <input ref={input} type="file" accept={IMAGE_TYPES.join(",")} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}
