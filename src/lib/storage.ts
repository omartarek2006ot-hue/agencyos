import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

export const BRAND_BUCKET = "brand-assets";
export const ATTACHMENTS_BUCKET = "attachments";
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** Public URL of a brand asset (logos, avatars). */
export function publicAssetUrl(path: string): string {
  const base = publicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
  return `${base}/storage/v1/object/public/${BRAND_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Recovers the object path from a stored public URL; null if it isn't one of ours. */
export function brandAssetPathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${BRAND_BUCKET}/`;
  const i = url.indexOf(marker);
  if (i < 0) return null;
  try {
    return url.slice(i + marker.length).split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/** File names are kept for display; the storage key uses a safe version. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(-120);
  return cleaned || "file";
}

/** Best-effort removal; failures are logged, never surfaced as data loss. */
export async function removeStorageObjects(supabase: SupabaseClient, bucket: string, paths: string[]) {
  if (paths.length === 0) return;
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from(bucket).remove(paths.slice(i, i + 100));
    if (error) console.error(`[storage] could not remove ${paths.length} object(s) from ${bucket}:`, error.message);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const RECEIPTS_BUCKET = "receipts";
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const RECEIPT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
