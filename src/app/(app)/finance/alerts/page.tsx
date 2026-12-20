import type { Metadata } from "next";
import Link from "next/link";
import { BellOff, CheckCircle2 } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { TabNav } from "@/components/shared/tab-nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatInTz } from "@/lib/tz";
import { hasServiceRole } from "@/lib/supabase/admin";
import { hasEncryptionKey } from "@/lib/integrations/crypto";
import type { SearchParams } from "@/lib/list-params";
import { evaluateAlerts, getAlertRules, getAlerts, getDeliverySettings } from "@/features/alerts/queries";
import { ALERT_KINDS, RULE_META, SEVERITY_TONE } from "@/features/alerts/schema";
import { AcknowledgeButton, RecheckButton, RuleRow, WebhookForm } from "@/features/alerts/alert-controls";

export const metadata: Metadata = { title: "Financial Alerts" };

function first(v: string | string[] | undefined) { return Array.isArray(v) ? v[0] : v; }

export default async function FinancialAlertsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const tab = (["active", "resolved", "rules"] as const).find((t) => t === first(sp.tab)) ?? "active";
  const tz = ctx.organization.timezone;
  const canEdit = ctx.permissions.has("finance.write");
  if (tab === "active") await evaluateAlerts(ctx); // conditions are re-checked when the list is opened

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Financial Intelligence" title="Financial Alerts"
        description="Budget, profitability, invoicing and data-quality warnings. Alerts are checked when this page opens and on the daily schedule, and resolve themselves when the condition clears."
        actions={<RecheckButton />} />
      <TabNav label="Alerts" baseHref="/finance/alerts" active={tab}
        tabs={[{ key: "active", label: "Open" }, { key: "resolved", label: "Resolved" }, { key: "rules", label: "Rules & delivery" }]} />
      {tab === "rules" ? <RulesTab /> : <AlertList which={tab} />}
    </div>
  );

  async function AlertList({ which }: { which: "active" | "resolved" }) {
    const alerts = await getAlerts(ctx, which);
    if (alerts.length === 0) {
      return which === "active"
        ? <EmptyState icon={CheckCircle2} title="No open alerts" description="Nothing needs attention right now. Thresholds can be changed under Rules & delivery." />
        : <EmptyState compact icon={BellOff} title="No resolved alerts yet" description="Alerts move here once their condition clears." />;
    }
    return (
      <ul className="flex flex-col gap-2">
        {alerts.map((a) => (
          <li key={a.id} className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={SEVERITY_TONE[a.severity]} dot>{a.severity[0].toUpperCase() + a.severity.slice(1)}</Badge>
                <span className="text-[12px] text-subtle">{RULE_META[a.kind].label}</span>
                {a.status === "acknowledged" && <Badge tone="neutral">Acknowledged{a.acknowledged_by_name ? ` by ${a.acknowledged_by_name}` : ""}</Badge>}
              </div>
              <p className="mt-1 text-sm font-medium">{a.link ? <Link href={a.link} className="hover:text-gold">{a.title}</Link> : a.title}</p>
              <p className="text-[13px] text-muted">{a.message}</p>
              <p className="mt-1 text-[12px] text-subtle tabular">
                {which === "resolved" && a.resolved_at ? `Resolved ${formatInTz(a.resolved_at, tz, "datetime")} · ` : ""}
                First seen {formatInTz(a.first_detected_at, tz, "datetime")} · last checked {formatInTz(a.last_detected_at, tz, "datetime")}
              </p>
            </div>
            {a.status === "open" && <AcknowledgeButton id={a.id} />}
          </li>
        ))}
      </ul>
    );
  }

  async function RulesTab() {
    const [rules, delivery] = await Promise.all([getAlertRules(ctx), getDeliverySettings(ctx)]);
    const byKind = new Map(rules.map((r) => [r.kind, r]));
    const ready = canEdit && hasServiceRole() && hasEncryptionKey();
    return (
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader className="flex-col gap-1">
            <CardTitle>Rules</CardTitle>
            <CardDescription>{canEdit ? "Turn alerts on or off and set when they trigger." : "Only people who can record financial data can change rules."}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {ALERT_KINDS.filter((k) => byKind.has(k)).map((k) => {
              const r = byKind.get(k)!;
              return <RuleRow key={k} kind={k} enabled={r.enabled} threshold={r.threshold} minAmount={r.min_amount} currency={ctx.organization.base_currency} canEdit={canEdit} />;
            })}
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardHeader className="flex-col gap-1">
            <CardTitle>Delivery</CardTitle>
            <CardDescription>Alerts always appear here and in team notifications. A webhook (Slack, Teams or similar) can also receive them.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2 text-[12px]">
              <Badge tone={delivery.enabled && delivery.webhook_host ? "success" : "neutral"} dot>{delivery.enabled && delivery.webhook_host ? `Sending to ${delivery.webhook_host}` : "Webhook off"}</Badge>
              {delivery.last_delivery_at && <span className="text-subtle">Last delivered {formatInTz(delivery.last_delivery_at, tz, "datetime")}</span>}
            </div>
            {delivery.last_delivery_error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">{delivery.last_delivery_error}</p>}
            {canEdit && !ready && <p className="text-[13px] text-warning">Webhook delivery needs SUPABASE_SERVICE_ROLE_KEY and INTEGRATIONS_ENCRYPTION_KEY on the server.</p>}
            {canEdit ? <WebhookForm host={delivery.webhook_host} enabled={delivery.enabled} minSeverity={delivery.min_severity} ready={ready} />
              : <p className="text-[13px] text-muted">Only people who can record financial data can change delivery.</p>}
          </CardContent>
        </Card>
      </div>
    );
  }
}
