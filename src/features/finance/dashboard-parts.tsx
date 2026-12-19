import * as React from "react";
import Link from "next/link";
import type Decimal from "decimal.js";
import { AlertTriangle, ChevronRight, Filter, Info, Megaphone } from "lucide-react";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  fmtMultiple, fmtPct, fmtSignedPct, variance, type CampaignMetrics, type CampaignRollupRow, type Ratio,
} from "@/lib/finance/calc";
import { PerformanceBadge } from "./badges";
import { PLATFORM_LABEL, type AdPlatform } from "./schema";

/** Section heading used to keep campaign results and MUSE's own finances visibly apart. */
export function SectionHeading({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 max-w-3xl text-xs text-muted">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** A KPI tile with an optional plan comparison. Text uses text inks; tone only marks state. */
export function Kpi({ label, value, plan, sub, tone = "default", higherIsBetter = true }: {
  label: string;
  value: string;
  plan?: { value: string; actual?: Decimal | Ratio; expected?: Decimal | Ratio } | null;
  sub?: React.ReactNode;
  tone?: "default" | "danger";
  higherIsBetter?: boolean;
}) {
  let delta: React.ReactNode = null;
  if (plan && plan.actual != null && plan.expected != null) {
    const v = variance(plan.expected, plan.actual);
    if (v.variance && !v.variance.isZero()) {
      const good = v.variance.isPositive() === higherIsBetter;
      delta = <span className={good ? "text-success" : "text-danger"}>{fmtSignedPct(v.variancePct)}</span>;
    }
  }
  return (
    <div className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-3.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <div>
        <div className={cn("tabular text-[20px] leading-none font-semibold tracking-tight whitespace-nowrap", tone === "danger" && "text-danger")}>{value}</div>
        {plan && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-subtle">
            <span>Plan <span className="tabular text-muted">{plan.value}</span></span>
            {delta && <><span aria-hidden>·</span>{delta}</>}
          </div>
        )}
        {sub && <div className="mt-1.5 text-xs text-subtle">{sub}</div>}
      </div>
    </div>
  );
}

export function PlatformNotice({ platform }: { platform?: AdPlatform }) {
  if (!platform) return null;
  return (
    <div role="note" className="flex items-start gap-2 rounded-md border border-info/30 bg-info-soft px-3 py-2 text-[13px] text-info">
      <Filter className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        Showing only revenue and expenses tagged <strong className="font-semibold">{PLATFORM_LABEL[platform]}</strong>, and that
        platform&apos;s reported delivery figures. Untagged entries are excluded, so campaign totals are partial. MUSE&apos;s own
        invoices are not platform-specific and are unaffected.
      </p>
    </div>
  );
}

export type Alert = { tone: "danger" | "warning" | "info"; title: string; detail: string; href?: string };

export function AlertList({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) {
    return <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-[13px] text-muted">No financial alerts for this view.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {alerts.map((a, i) => {
        const body = (
          <div className="flex items-start gap-2.5 px-3 py-2.5">
            {a.tone === "info"
              ? <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
              : <AlertTriangle className={cn("mt-0.5 size-4 shrink-0", a.tone === "danger" ? "text-danger" : "text-warning")} aria-hidden />}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{a.title}</p>
              <p className="text-xs text-muted">{a.detail}</p>
            </div>
            {a.href && <ChevronRight className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />}
          </div>
        );
        return <li key={i}>{a.href ? <Link href={a.href} className="block hover:bg-surface-2/60">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}

/** Campaign comparison. Ratios with a zero denominator show N/A. */
export function CampaignTable({ rows, base, showClient = true, emptyHint }: {
  rows: { row: CampaignRollupRow; m: CampaignMetrics }[];
  base: string;
  showClient?: boolean;
  emptyHint?: string;
}) {
  if (rows.length === 0) {
    return <EmptyState icon={Megaphone} title="No campaigns match" description={emptyHint ?? "Create a campaign under Projects & Campaigns, then record its revenue and costs."} />;
  }
  return (
    <Table>
      <THead>
        <TR className="hover:bg-transparent">
          <TH className="pl-5">Campaign</TH>
          <TH className="text-right">Net revenue</TH>
          <TH className="hidden text-right md:table-cell">Investment</TH>
          <TH className="text-right">Profit</TH>
          <TH className="hidden text-right lg:table-cell">ROI</TH>
          <TH className="hidden text-right lg:table-cell">ROAS</TH>
          <TH className="hidden xl:table-cell">Budget used</TH>
          <TH className="pr-5">Status</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map(({ row, m }) => (
          <TR key={row.campaign_id}>
            <TD className="pl-5">
              <Link href={`/finance/campaigns/${row.campaign_id}`} className="font-medium hover:text-gold">{row.campaign_name}</Link>
              {showClient && <div className="text-xs text-muted">{row.client_name}</div>}
            </TD>
            <TD className="tabular text-right text-[13px]">{formatMoney(m.netRevenue, base)}</TD>
            <TD className="tabular hidden text-right text-[13px] md:table-cell">{formatMoney(m.totalInvestment, base)}</TD>
            <TD className={cn("tabular text-right text-[13px]", m.profit.isNegative() && "text-danger")}>{formatMoney(m.profit, base)}</TD>
            <TD className="tabular hidden text-right text-[13px] lg:table-cell">{fmtPct(m.roi)}</TD>
            <TD className="tabular hidden text-right text-[13px] lg:table-cell">{fmtMultiple(m.roas)}</TD>
            <TD className="hidden text-[13px] xl:table-cell">
              {m.hasBudget && !m.approvedBudget.isZero() ? <UtilizationBar value={m.budgetUtilization} /> : <span className="text-xs text-subtle">No approved budget</span>}
            </TD>
            <TD className="pr-5"><PerformanceBadge status={m.status} /></TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

export function UtilizationBar({ value, className }: { value: Ratio; className?: string }) {
  const n = value === null ? 0 : value.toNumber();
  const over = n > 100;
  return (
    <div className={cn("flex min-w-28 items-center gap-2", className)}>
      <div role="progressbar" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(n)}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
        <div className={cn("h-full rounded-full", over ? "bg-danger" : "bg-gold")} style={{ width: `${Math.min(100, Math.max(0, n))}%` }} />
      </div>
      <span className={cn("tabular w-12 text-right text-xs", over ? "text-danger" : "text-muted")}>{fmtPct(value, 0)}</span>
    </div>
  );
}

type VarLine = { label: string; expected: Decimal | Ratio; actual: Decimal | Ratio; kind: "money" | "pct" | "multiple"; higherIsBetter: boolean; strong?: boolean };

/** Expected vs actual with absolute and percentage variance (percentage base: |expected|). */
export function VarianceTable({ m, base }: { m: CampaignMetrics; base: string }) {
  const lines: VarLine[] = [
    { label: "Net revenue", expected: m.expected.revenue, actual: m.netRevenue, kind: "money", higherIsBetter: true },
    { label: "Ad spend", expected: m.expected.adSpend, actual: m.costs.adSpend, kind: "money", higherIsBetter: false },
    { label: "Production", expected: m.expected.production, actual: m.costs.production, kind: "money", higherIsBetter: false },
    { label: "Influencers", expected: m.expected.influencer, actual: m.costs.influencer, kind: "money", higherIsBetter: false },
    { label: "Agency fees", expected: m.expected.agencyFees, actual: m.costs.agencyFees, kind: "money", higherIsBetter: false },
    { label: "Other costs", expected: m.expected.other, actual: m.costs.other, kind: "money", higherIsBetter: false },
    { label: "Total investment", expected: m.expected.totalInvestment, actual: m.totalInvestment, kind: "money", higherIsBetter: false, strong: true },
    { label: "Profit", expected: m.expected.profit, actual: m.profit, kind: "money", higherIsBetter: true, strong: true },
    { label: "ROI", expected: m.expected.roi, actual: m.roi, kind: "pct", higherIsBetter: true },
    { label: "ROAS", expected: m.expected.roas, actual: m.roas, kind: "multiple", higherIsBetter: true },
    { label: "Profit margin", expected: m.expected.profitMargin, actual: m.profitMargin, kind: "pct", higherIsBetter: true },
  ];
  const fmt = (v: Decimal | Ratio, kind: VarLine["kind"]) =>
    kind === "money" ? (v === null ? "N/A" : formatMoney(v, base)) : kind === "pct" ? fmtPct(v) : fmtMultiple(v);
  const fmtDelta = (v: Ratio, kind: VarLine["kind"]) => {
    if (v === null) return "N/A";
    if (kind === "money") return `${v.isPositive() && !v.isZero() ? "+" : ""}${formatMoney(v, base)}`;
    if (kind === "pct") return `${v.isPositive() && !v.isZero() ? "+" : ""}${v.toFixed(1)} pts`;
    return `${v.isPositive() && !v.isZero() ? "+" : ""}${v.toFixed(2)}×`;
  };
  return (
    <Table>
      <THead>
        <TR className="hover:bg-transparent">
          <TH className="pl-5">Line</TH>
          <TH className="text-right">Expected</TH>
          <TH className="text-right">Actual</TH>
          <TH className="text-right">Variance</TH>
          <TH className="pr-5 text-right">Variance %</TH>
        </TR>
      </THead>
      <TBody>
        {lines.map((l) => {
          const v = variance(l.expected, l.actual);
          const tone = v.variance === null || v.variance.isZero() ? "" : v.variance.isPositive() === l.higherIsBetter ? "text-success" : "text-danger";
          return (
            <TR key={l.label} className={l.strong ? "font-medium" : undefined}>
              <TD className="pl-5 text-[13px]">{l.label}</TD>
              <TD className="tabular text-right text-[13px] text-muted">{fmt(l.expected, l.kind)}</TD>
              <TD className="tabular text-right text-[13px]">{fmt(l.actual, l.kind)}</TD>
              <TD className={cn("tabular text-right text-[13px]", tone)}>{fmtDelta(v.variance, l.kind)}</TD>
              <TD className={cn("tabular pr-5 text-right text-[13px]", tone)}>{l.kind === "money" ? fmtSignedPct(v.variancePct) : "—"}</TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

/** Label/value list. */
export function Pairs({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-[13px]">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-muted">{k}</dt>
          <dd className="tabular text-right">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/** Standard alerts derived from campaign metrics. */
export function campaignAlerts(rows: { row: CampaignRollupRow; m: CampaignMetrics }[], base: string): Alert[] {
  const out: Alert[] = [];
  for (const { row, m } of rows) {
    const href = `/finance/campaigns/${row.campaign_id}`;
    if (m.status === "over_budget") out.push({ tone: "danger", title: `${row.campaign_name} is over budget`, detail: `${fmtPct(m.budgetUtilization)} of the approved ${formatMoney(m.approvedBudget, base)} used.`, href });
    else if (m.status === "loss") out.push({ tone: "danger", title: `${row.campaign_name} is loss-making`, detail: `Profit ${formatMoney(m.profit, base)} on ${formatMoney(m.totalInvestment, base)} invested.`, href });
    else if (m.status === "below_plan") out.push({ tone: "warning", title: `${row.campaign_name} is below plan`, detail: `Profit ${formatMoney(m.profit, base)} vs ${formatMoney(m.expected.profit, base)} expected.`, href });
    else if (m.hasBudget && m.budgetUtilization !== null && m.budgetUtilization.greaterThanOrEqualTo(85)) {
      out.push({ tone: "warning", title: `${row.campaign_name} has used ${fmtPct(m.budgetUtilization, 0)} of its budget`, detail: "Approaching the approved budget.", href });
    }
    if (row.unverified_count > 0) {
      out.push({ tone: "info", title: `${row.unverified_count} unverified revenue ${row.unverified_count === 1 ? "entry" : "entries"} on ${row.campaign_name}`, detail: "Not yet confirmed against the client's sales records.", href: `/finance/ledger?campaign=${row.campaign_id}&verification=unverified` });
    }
  }
  return out;
}

/** "last 12 months" / "1 Dec 2026 – 18 Dec 2026", for use mid-sentence. */
export function rangePhrase(range: { preset: string; label: string }) {
  return range.preset === "custom" ? `between ${range.label}` : range.label.toLowerCase();
}
