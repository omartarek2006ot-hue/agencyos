import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { IMPORT_COLUMNS, IMPORT_KINDS, IMPORT_KIND_LABEL } from "@/lib/imports/validate";
import type { KindInfo } from "./import-wizard";

export type ImportBatch = {
  id: string; kind: string; file_name: string; row_count: number; inserted_count: number; skipped_count: number;
  created_at: string; created_by_name: string | null;
};

export async function getImportBatches(ctx: SessionContext, limit = 25): Promise<ImportBatch[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("import_batches")
    .select("id, kind, file_name, row_count, inserted_count, skipped_count, created_at, by:profiles!import_batches_created_by_fkey(full_name)")
    .eq("organization_id", ctx.organization.id).order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(`Could not load imports: ${error.message}`);
  return (data ?? []).map(({ by, ...b }) => ({ ...b, created_by_name: (by as unknown as { full_name: string } | null)?.full_name ?? null }));
}

const DESCRIPTIONS: Record<(typeof IMPORT_KINDS)[number], string> = {
  sales: "Client sales (for example a store export). Saved as client-reported, unverified revenue. Rows whose order reference is already recorded for the client are skipped.",
  expenses: "Costs such as production, influencer fees or ad spend invoices. Each row becomes a separate expense.",
  ad_performance: "Daily results exported from an ad platform, kept as platform-reported figures. Days already imported for the same campaign, platform and platform campaign are skipped; API-synced days take precedence over imported ones.",
  conversions: "Orders with the ad touchpoints that led to them, for attribution. Put one row per touchpoint; rows with the same order reference form one conversion.",
};

export function importKinds(): KindInfo[] {
  return IMPORT_KINDS.map((kind) => ({
    kind, label: IMPORT_KIND_LABEL[kind], description: DESCRIPTIONS[kind],
    columns: IMPORT_COLUMNS[kind].map((c) => ({ label: c.label, required: !!c.required, ...(c.hint ? { hint: c.hint } : {}) })),
  }));
}
