import "server-only";
import Decimal from "decimal.js";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import type { DateRange } from "@/lib/date-range";
import type { AdPlatform } from "@/features/finance/schema";
import type { AttributionModel } from "./schema";

export type AttributionSettings = {
  id: string | null; client_id: string | null; model: AttributionModel; click_window_days: number; view_window_days: number;
  position_first_pct: string; position_last_pct: string; notes: string | null; updated_at: string | null; inherited: boolean;
};

const DEFAULTS: Omit<AttributionSettings, "client_id" | "inherited"> = {
  id: null, model: "last_touch", click_window_days: 7, view_window_days: 1, position_first_pct: "40", position_last_pct: "40", notes: null, updated_at: null,
};

/** The client's own settings, else the organization default, else the built-in defaults (7-day click, 1-day view, last touch). */
export async function getAttributionSettings(ctx: SessionContext, clientId?: string): Promise<AttributionSettings> {
  const supabase = await createClient();
  const { data } = await supabase.from("attribution_settings")
    .select("id, client_id, model, click_window_days, view_window_days, position_first_pct, position_last_pct, notes, updated_at")
    .eq("organization_id", ctx.organization.id);
  const own = clientId ? data?.find((s) => s.client_id === clientId) : undefined;
  const org = data?.find((s) => s.client_id === null);
  if (own) return { ...own, inherited: false } as AttributionSettings;
  if (org) return { ...org, client_id: clientId ?? null, id: clientId ? null : org.id, inherited: !!clientId } as AttributionSettings;
  return { ...DEFAULTS, client_id: clientId ?? null, inherited: !!clientId };
}

export type SourceSplit = { platform: AdPlatform; reportedValue: string | null; reportedSpend: string; conversions: string };
export type AttributionRow = {
  campaignId: string; campaignName: string; clientName: string;
  platforms: SourceSplit[];
  /** Sum of what each platform claims. Platforms can claim the same sale, so this is not deduplicated. */
  platformClaimed: Decimal | null;
  platformsWithoutValue: AdPlatform[];
  attributedValue: Decimal; attributedConversions: Decimal; attributedVerified: Decimal;
  byPlatform: { platform: AdPlatform | null; value: Decimal }[];
  clientReported: Decimal; clientVerified: Decimal;
};
export type AttributionReport = {
  rows: AttributionRow[];
  unattributed: { conversions: Decimal; value: Decimal; verified: Decimal } | null;
  conversionsTotal: number;
};

export async function getAttributionReport(
  ctx: SessionContext,
  opts: { range: DateRange; clientId?: string; settings: Pick<AttributionSettings, "model" | "click_window_days" | "view_window_days" | "position_first_pct" | "position_last_pct"> },
): Promise<AttributionReport> {
  const supabase = await createClient();
  const org = ctx.organization.id;
  const s = opts.settings;
  const [rollup, reported, attributed, convCount] = await Promise.all([
    supabase.rpc("finance_campaign_rollup", {
      p_org: org, p_from: opts.range.from, p_to: opts.range.to, p_client: opts.clientId ?? null, p_campaign: null, p_platform: null, p_currency: null,
    }),
    supabase.rpc("platform_reported_by_campaign", { p_org: org, p_from: opts.range.from, p_to: opts.range.to, p_client: opts.clientId ?? null }),
    supabase.rpc("attribution_by_campaign", {
      p_org: org, p_from: opts.range.from, p_to: opts.range.to, p_client: opts.clientId ?? null, p_model: s.model,
      p_click_days: s.click_window_days, p_view_days: s.view_window_days, p_first_pct: s.position_first_pct, p_last_pct: s.position_last_pct,
    }),
    supabase.from("conversion_events").select("id", { count: "exact", head: true }).eq("organization_id", org),
  ]);
  for (const r of [rollup, reported, attributed]) if (r.error) throw new Error(`Could not load attribution: ${r.error.message}`);

  const rows = new Map<string, AttributionRow>();
  const zero = () => new Decimal(0);
  const ensure = (id: string, name = "", client = "") => {
    let r = rows.get(id);
    if (!r) {
      r = { campaignId: id, campaignName: name, clientName: client, platforms: [], platformClaimed: null, platformsWithoutValue: [],
        attributedValue: zero(), attributedConversions: zero(), attributedVerified: zero(), byPlatform: [], clientReported: zero(), clientVerified: zero() };
      rows.set(id, r);
    }
    return r;
  };
  for (const c of (rollup.data ?? []) as { campaign_id: string; campaign_name: string; client_name: string; net_revenue: string; verified_revenue: string }[]) {
    const r = ensure(c.campaign_id, c.campaign_name, c.client_name);
    r.clientReported = new Decimal(c.net_revenue ?? 0);
    r.clientVerified = new Decimal(c.verified_revenue ?? 0);
  }
  for (const p of (reported.data ?? []) as { campaign_id: string; platform: AdPlatform; reported_spend: string; reported_value: string | null; conversions: string }[]) {
    const r = ensure(p.campaign_id);
    r.platforms.push({ platform: p.platform, reportedValue: p.reported_value, reportedSpend: p.reported_spend, conversions: p.conversions });
    if (p.reported_value === null) r.platformsWithoutValue.push(p.platform);
    else r.platformClaimed = (r.platformClaimed ?? zero()).plus(p.reported_value);
  }
  let unattributed: AttributionReport["unattributed"] = null;
  for (const a of (attributed.data ?? []) as { campaign_id: string | null; platform: AdPlatform | null; conversions: string; attributed_value: string; verified_value: string }[]) {
    if (!a.campaign_id) {
      unattributed = { conversions: new Decimal(a.conversions), value: new Decimal(a.attributed_value ?? 0), verified: new Decimal(a.verified_value ?? 0) };
      continue;
    }
    const r = ensure(a.campaign_id);
    r.attributedValue = r.attributedValue.plus(a.attributed_value ?? 0);
    r.attributedConversions = r.attributedConversions.plus(a.conversions ?? 0);
    r.attributedVerified = r.attributedVerified.plus(a.verified_value ?? 0);
    r.byPlatform.push({ platform: a.platform, value: new Decimal(a.attributed_value ?? 0) });
  }
  // Fill names for campaigns that only appear in platform or attribution data (e.g. no sales in the range).
  const missing = [...rows.values()].filter((r) => !r.campaignName).map((r) => r.campaignId);
  if (missing.length) {
    const { data } = await supabase.from("projects").select("id, name, client:clients(name)").in("id", missing);
    for (const p of data ?? []) {
      const r = rows.get(p.id)!;
      r.campaignName = p.name;
      r.clientName = (p.client as unknown as { name: string } | null)?.name ?? "";
    }
  }
  const list = [...rows.values()]
    .filter((r) => r.platforms.length || !r.attributedValue.isZero() || !r.clientReported.isZero())
    .sort((a, b) => b.clientReported.comparedTo(a.clientReported) || a.campaignName.localeCompare(b.campaignName));
  return { rows: list, unattributed, conversionsTotal: convCount.count ?? 0 };
}
