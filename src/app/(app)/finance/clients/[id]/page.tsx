import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Wallet } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ClientStatusBadge } from "@/components/shared/status";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/tz";
import type { SearchParams } from "@/lib/list-params";
import { agencyPosition, campaignMetrics, fmtMultiple, fmtPct, sumCampaigns } from "@/lib/finance/calc";
import {
  entryOptions, getAgencySummary, getCampaignRollup, getClientBasics, getFinanceOptions, getFinancialProfile, getMonthlyTrend,
  getUnlinkedTotals, listClientPayments, parseFinanceFilters,
} from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { TrendChart } from "@/features/finance/charts";
import { CampaignTable, Kpi, Pairs, PlatformNotice, SectionHeading, rangePhrase } from "@/features/finance/dashboard-parts";
import { SourceNote } from "@/features/finance/badges";
import { ProfileForm } from "@/features/finance/plan-forms";
import { RecordExpenseButton, RecordRevenueButton } from "@/features/finance/entry-forms";
import { PAYMENT_METHOD_LABEL } from "@/features/finance/schema";
import { AskAiLink } from "@/features/ai/ask-ai-link";

export const metadata: Metadata = { title: "Client Financials" };

export default async function ClientFinancePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const client = await getClientBasics(ctx, id);
  if (!client) notFound();

  const f = { ...parseFinanceFilters(await searchParams, ctx), client: id };
  const base = ctx.organization.base_currency;
  const canWrite = ctx.permissions.has("finance.write");
  const [options, rollup, trend, summary, unlinked, payments, profile] = await Promise.all([
    getFinanceOptions(ctx),
    getCampaignRollup(ctx, f),
    getMonthlyTrend(ctx, f),
    getAgencySummary(ctx, f),
    getUnlinkedTotals(ctx, f),
    listClientPayments(ctx, id),
    getFinancialProfile(ctx, id),
  ]);
  const clientOptions = { ...options, campaigns: options.campaigns.filter((c) => c.client_id === id) };
  const rows = rollup.map((row) => ({ row, m: campaignMetrics(row) }));
  const m = sumCampaigns(rollup);
  const agency = agencyPosition(summary);
  const loose = f.campaign ? undefined : unlinked.get(id);
  const entry = entryOptions(ctx, options);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5">
        <Link href="/finance/clients" className="inline-flex w-fit items-center gap-1 text-xs text-muted hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden /> Client Financials
        </Link>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight md:text-[22px]">{client.name}</h1>
              <ClientStatusBadge status={client.status} />
            </div>
            <p className="mt-1 text-sm text-muted">
              {client.industry ? `${client.industry} · ` : ""}
              <Link href={`/clients/${id}`} className="hover:text-gold">Client profile</Link>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AskAiLink ctx={ctx} question={`Summarize ${client.name}'s performance over the last 90 days: campaign profitability, budget pacing, outstanding invoices, and what to improve.`} />
            {canWrite && (
              <>
                <RecordExpenseButton options={entry} defaults={{ clientId: id }} variant="secondary" />
                <RecordRevenueButton options={entry} defaults={{ clientId: id }} />
              </>
            )}
          </div>
        </div>
      </div>

      <FinanceFilterBar range={f.range} options={clientOptions} show={{ client: false, campaign: true, platform: true, currency: true }} />
      <PlatformNotice platform={f.platform} />

      <section className="flex flex-col gap-3" aria-label="Campaign results">
        <SectionHeading title="Campaign results" description={`${client.name}'s sales and the costs invested in their campaigns, ${rangePhrase(f.range)}.`} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
          <Kpi label="Attributed revenue" value={formatMoney(m.attributedRevenue, base)} sub={`Net revenue ${formatMoney(m.netRevenue, base)}`} />
          <Kpi label="Total investment" value={formatMoney(m.totalInvestment, base)} sub={`Ad spend ${formatMoney(m.costs.adSpend, base)}`} />
          <Kpi label="Agency fees" value={formatMoney(m.costs.agencyFees, base)} sub="Recorded as a campaign cost" />
          <Kpi label="Profit" value={formatMoney(m.profit, base)} tone={m.profit.isNegative() ? "danger" : "default"} sub={`Margin ${fmtPct(m.profitMargin)}`} />
          <Kpi label="ROI" value={fmtPct(m.roi)} sub="Profit ÷ investment" />
          <Kpi label="ROAS" value={fmtMultiple(m.roas)} sub="Attributed revenue ÷ ad spend" />
        </div>
        {loose && (!loose.revenue.isZero() || !loose.costs.isZero()) && (
          <p className="rounded-md border border-border bg-surface-2/40 px-3 py-2 text-xs text-muted">
            Also recorded for {client.name} without a campaign: revenue {formatMoney(loose.revenue, base)}, costs {formatMoney(loose.costs, base)}.
            These are not included above. <Link href={`/finance/ledger?client=${id}`} className="text-gold hover:underline">Review in the ledger</Link>
          </p>
        )}
        <Card>
          <CardHeader><CardTitle>Revenue vs costs by month</CardTitle></CardHeader>
          <CardContent>
            <TrendChart data={trend} currency={base} emptyTitle="Nothing recorded in this period" emptyHint="Try a longer date range."
              series={[{ key: "net_revenue", label: "Net revenue", color: "var(--chart-1)" }, { key: "total_costs", label: "Campaign costs", color: "var(--chart-2)" }]} />
          </CardContent>
        </Card>
        <Card className="overflow-hidden">
          <CardHeader><CardTitle>Campaigns</CardTitle></CardHeader>
          <CampaignTable rows={rows} base={base} showClient={false} emptyHint={`${client.name} has no campaigns yet.`} />
        </Card>
      </section>

      <section className="flex flex-col gap-3" aria-label="MUSE billing">
        <SectionHeading title="MUSE billing" description="What MUSE invoiced this client and what they paid."
          actions={<Button asChild size="sm" variant="ghost"><Link href={`/finance/invoices?client=${id}`}>Invoices <ArrowRight /></Link></Button>} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Invoiced" value={formatMoney(agency.invoiced, base)} />
          <Kpi label="Payments received" value={formatMoney(agency.collected, base)} sub={`Collection rate ${fmtPct(agency.collectionRate, 0)}`} />
          <Kpi label="Outstanding" value={formatMoney(agency.outstanding, base)} sub={`${summary.outstanding_count} open`} />
          <Kpi label="Overdue" value={formatMoney(agency.overdue, base)} tone={agency.overdue.isZero() ? "default" : "danger"} sub={`${summary.overdue_count} past due`} />
        </div>
        <div className="grid gap-3 lg:grid-cols-5">
          <Card className="overflow-hidden lg:col-span-3">
            <CardHeader>
              <div>
                <CardTitle>Recent payments</CardTitle>
                <CardDescription>Latest 10, in the currency received.</CardDescription>
              </div>
            </CardHeader>
            {payments.length === 0 ? (
              <EmptyState compact icon={Wallet} title="No payments yet" description="Payments recorded against invoices appear here." />
            ) : (
              <Table>
                <THead>
                  <TR className="hover:bg-transparent">
                    <TH className="pl-5">Date</TH>
                    <TH>Invoice</TH>
                    <TH className="hidden sm:table-cell">Method</TH>
                    <TH className="pr-5 text-right">Amount</TH>
                  </TR>
                </THead>
                <TBody>
                  {payments.map((p) => (
                    <TR key={p.id}>
                      <TD className="tabular pl-5 text-[13px]">{formatDate(p.paid_at)}</TD>
                      <TD className="text-[13px]">
                        {p.invoice ? <Link href={`/finance/invoices/${p.invoice.id}`} className="font-mono hover:text-gold">{p.invoice.invoice_number}</Link> : "—"}
                      </TD>
                      <TD className="hidden text-[13px] text-muted sm:table-cell">{PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? p.method}</TD>
                      <TD className="tabular pr-5 text-right text-[13px]">{formatMoney(p.amount, p.currency)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader>
              <div>
                <CardTitle>Billing profile</CardTitle>
                <CardDescription>Defaults for new invoices to {client.name}.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {canWrite ? (
                <ProfileForm clientId={id} profile={profile} currencies={options.currencies} canWrite={canWrite} />
              ) : profile ? (
                <Pairs rows={[
                  ["Billing currency", profile.billing_currency ?? base],
                  ["Payment terms", `${profile.payment_terms_days} days`],
                  ["Default tax rate", `${profile.default_tax_rate}%`],
                  ["Tax registration", profile.tax_registration_number ?? "—"],
                  ["Billing email", profile.billing_email ?? "—"],
                ]} />
              ) : (
                <p className="text-[13px] text-muted">No billing profile set.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
      <SourceNote>All amounts in {base} at the rate frozen on each entry, unless shown otherwise. N/A means the figure needs a non-zero denominator.</SourceNote>
    </div>
  );
}
