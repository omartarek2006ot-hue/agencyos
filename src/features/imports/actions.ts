"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission, type SessionContext } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { ImportFileError, readSheet } from "@/lib/imports/parse";
import { IMPORT_KINDS, rowKey, summarize, validateSheet, type ImportKind, type Lookups, type ValidationResult } from "@/lib/imports/validate";

const PREVIEW_ROWS = 300;

export type ImportPreview = {
  kind: ImportKind;
  fileName: string;
  matched: Record<string, string>;
  ignored: string[];
  missing: string[];
  counts: { total: number; errors: number; duplicates: number; existing: number; ready: number };
  columns: { key: string; label: string }[];
  rows: { line: number; display: Record<string, string>; errors: string[]; duplicate: string | null }[];
  truncated: boolean;
  /** The same file (byte for byte) was imported before. */
  previous: { fileName: string; at: string; by: string | null; inserted: number } | null;
};

async function lookups(ctx: SessionContext): Promise<Lookups> {
  const supabase = await createClient();
  const org = ctx.organization.id;
  const [{ data: currencies }, { data: rates }, { data: clients }, { data: campaigns }] = await Promise.all([
    supabase.from("currencies").select("code").eq("is_active", true),
    supabase.from("currency_rates").select("currency, effective_date").eq("organization_id", org),
    supabase.from("clients").select("id, name").eq("organization_id", org),
    supabase.from("projects").select("id, name, client_id").eq("organization_id", org).eq("kind", "campaign"),
  ]);
  const rateDates = new Map<string, string[]>();
  for (const r of rates ?? []) rateDates.set(r.currency, [...(rateDates.get(r.currency) ?? []), r.effective_date]);
  return {
    timezone: ctx.organization.timezone,
    baseCurrency: ctx.organization.base_currency,
    currencies: new Set((currencies ?? []).map((c) => c.code as string)),
    rateDates,
    clients: clients ?? [],
    campaigns: (campaigns ?? []) as Lookups["campaigns"],
  };
}

/** Keys of valid rows that are already recorded (so the preview can say they will be skipped). */
async function existingKeys(ctx: SessionContext, kind: ImportKind, v: ValidationResult): Promise<Set<string>> {
  const supabase = await createClient();
  const org = ctx.organization.id;
  const valid = v.rows.filter((r) => !r.errors.length).map((r) => r.values);
  const found = new Set<string>();
  const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 150) }, (_, i) => xs.slice(i * 150, i * 150 + 150));
  if (kind === "sales" || kind === "conversions") {
    const refs = [...new Set(valid.map((x) => x.order_reference).filter((x): x is string => !!x))];
    for (const part of chunks(refs)) {
      const q = kind === "sales"
        ? supabase.from("financial_revenues").select("client_id, order_reference").eq("organization_id", org).is("voided_at", null).in("order_reference", part)
        : supabase.from("conversion_events").select("client_id, order_reference").eq("organization_id", org).in("order_reference", part);
      const { data } = await q;
      for (const r of data ?? []) found.add(rowKey(kind, { client_id: r.client_id, order_reference: r.order_reference })!);
    }
  } else if (kind === "ad_performance") {
    const ids = [...new Set(valid.map((x) => x.campaign_id).filter((x): x is string => !!x))];
    const dates = valid.map((x) => x.performance_date!).filter(Boolean).sort();
    if (ids.length && dates.length) {
      for (const part of chunks(ids)) {
        const { data } = await supabase.from("ad_performance_daily").select("campaign_id, platform, performance_date, external_campaign_id")
          .eq("organization_id", org).in("campaign_id", part).gte("performance_date", dates[0]).lte("performance_date", dates[dates.length - 1]);
        for (const r of data ?? []) found.add(rowKey(kind, r)!);
      }
    }
  }
  return found;
}

const kindSchema = z.enum(IMPORT_KINDS);

async function analyse(formData: FormData) {
  const ctx = await requirePermission("finance.write");
  const kind = kindSchema.parse(formData.get("kind"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new ImportFileError("Choose a file to import.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sheet = readSheet(file.name, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const supabase = await createClient();
  const [result, { data: prev }] = await Promise.all([
    lookups(ctx).then((lk) => validateSheet(kind, sheet, lk)),
    supabase.from("import_batches").select("file_name, created_at, inserted_count, by:profiles!import_batches_created_by_fkey(full_name)")
      .eq("organization_id", ctx.organization.id).eq("kind", kind).eq("file_sha256", sha256)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const previous = prev ? {
    fileName: prev.file_name as string, at: prev.created_at as string, inserted: prev.inserted_count as number,
    by: (prev.by as unknown as { full_name: string } | null)?.full_name ?? null,
  } : null;
  const existing = result.missing.length ? new Set<string>() : await existingKeys(ctx, kind, result);
  for (const r of result.rows) {
    if (r.errors.length || r.duplicate) continue;
    const key = rowKey(kind, r.values);
    // For conversions, the rows of one order are its touchpoints: only the order as a whole is "already recorded".
    if (key && existing.has(key)) r.duplicate = kind === "conversions" ? "Order already recorded" : "Already recorded";
  }
  return { ctx, kind, fileName: file.name, result, sha256, previous };
}

function toPreview(kind: ImportKind, fileName: string, result: ValidationResult, previous: ImportPreview["previous"]): ImportPreview {
  const s = summarize(result);
  const existing = result.rows.filter((r) => !r.errors.length && r.duplicate && /recorded/.test(r.duplicate)).length;
  // Problems first, so they are visible without scrolling.
  const ordered = [...result.rows].sort((a, b) => Number(!!b.errors.length) - Number(!!a.errors.length) || a.line - b.line);
  return {
    kind, fileName,
    matched: result.matched, ignored: result.ignored, missing: result.missing,
    counts: { total: s.total, errors: s.errors, duplicates: s.duplicates - existing, existing, ready: s.ready },
    columns: result.columns.filter((c) => result.matched[c.key] !== undefined).map((c) => ({ key: c.key, label: c.label })),
    rows: ordered.slice(0, PREVIEW_ROWS).map(({ line, display, errors, duplicate }) => ({ line, display, errors, duplicate })),
    truncated: ordered.length > PREVIEW_ROWS,
    previous,
  };
}

function fileError(err: unknown): ActionResult<never> | null {
  return err instanceof ImportFileError ? { ok: false, error: err.message } : null;
}

export async function previewImport(formData: FormData): Promise<ActionResult<ImportPreview>> {
  return runAction(async () => {
    try {
      const { kind, fileName, result, previous } = await analyse(formData);
      return { ok: true, data: toPreview(kind, fileName, result, previous) };
    } catch (err) {
      return fileError(err) ?? Promise.reject(err);
    }
  });
}

/**
 * Re-reads and re-validates the same file on the server (nothing from the browser's preview is trusted),
 * then saves every valid row in one transaction. Any row with an error blocks the whole import.
 */
export async function commitImport(formData: FormData): Promise<ActionResult<{ batchId: string; inserted: number; skipped: number }>> {
  return runAction(async () => {
    try {
      const { ctx, kind, fileName, result, sha256, previous } = await analyse(formData);
      if (previous && formData.get("confirmRepeat") !== "yes") {
        return { ok: false, error: `This exact file was already imported (${previous.fileName}). Confirm that you want to import it again.` };
      }
      if (result.missing.length) return { ok: false, error: `Missing required columns: ${result.missing.join(", ")}` };
      const s = summarize(result);
      if (s.errors) return { ok: false, error: `${s.errors} ${s.errors === 1 ? "row has" : "rows have"} errors. Fix the file and upload it again; nothing was imported.` };
      const rows = result.rows
        .filter((r) => kind === "conversions" ? r.duplicate !== "Order already recorded" : !r.duplicate)
        .map((r) => r.values);
      if (rows.length === 0) return { ok: false, error: "Every row in this file is already recorded; nothing to import." };
      const supabase = await createClient();
      const { data, error } = await supabase.rpc("commit_import", { p_org: ctx.organization.id, p_kind: kind, p_file_name: fileName, p_rows: rows, p_file_sha256: sha256 });
      if (error) return { ok: false, error: dbErrorMessage(error) };
      const r = data as { batch_id: string; inserted: number; skipped: number };
      const skipped = r.skipped + (s.total - rows.length);
      for (const p of ["/finance", "/finance/ledger", "/finance/campaigns", "/finance/clients", "/finance/integrations"]) revalidatePath(p);
      const noun = kind === "conversions" ? "conversion" : "row";
      return {
        ok: true, data: { batchId: r.batch_id, inserted: r.inserted, skipped },
        message: `Imported ${r.inserted} ${noun}${r.inserted === 1 ? "" : "s"}${skipped ? `; ${skipped} duplicate${skipped === 1 ? "" : "s"} skipped` : ""}.`,
      };
    } catch (err) {
      return fileError(err) ?? Promise.reject(err);
    }
  });
}
