import type { Metadata } from "next";
import Link from "next/link";
import Decimal from "decimal.js";
import { Users } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { fmtMultiple, fmtPct, sumCampaigns } from "@/lib/finance/calc";
import type { SearchParams } from "@/lib/list-params";
import { getBillingByClient, getCampaignRollup, getFinanceOptions, parseFinanceFilters } from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { PlatformNotice, rangePhrase } from "@/features/finance/dashboard-parts";
import { SourceNote } from "@/features/finance/badges";

export const metadata: Metadata = { title: "Client Financials" };

export default async function FinanceClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const f = { ...parseFinanceFilters(await searchParams, ctx), campaign: undefined };
  const base = ctx.organization.base_currency;
  const [options, rollup, billing] = await Promise.all([getFinanceOptions(ctx), getCampaignRollup(ctx, f), getBillingByClient(ctx, f)]);

  const clients = options.clients
    .filter((c) => !f.client || c.id === f.client)
    .map((c) => {
      const rows = rollup.filter((r) => r.client_id === c.id);
      const m = sumCampaigns(rows);
      const b = billing.get(c.id) ?? { invoiced: new Decimal(0), outstanding: new Decimal(0), overdue: 0 };
      return { client: c, campaigns: rows.length, m, b };
    })
    .sort((a, b) => b.m.netRevenue.comparedTo(a.m.netRevenue) || b.b.invoiced.comparedTo(a.b.invoiced) || a.client.name.localeCompare(b.client.name));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Client Financials"
        description={`Each client's campaign results next to what MUSE billed them, ${rangePhrase(f.range)}, in ${base}.`}
      />
      <FinanceFilterBar range={f.range} options={options} show={{ client: true, campaign: false, platform: true, currency: true }} />
      <PlatformNotice platform={f.platform} />
      <Card className="overflow-hidden">
        {clients.length === 0 ? (
          <EmptyState icon={Users} title="No clients yet" description="Add clients under Clients to track their financials." />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">Client</TH>
                <TH className="text-right">Campaign revenue</TH>
                <TH className="hidden text-right md:table-cell">Investment</TH>
                <TH className="text-right">Profit</TH>
                <TH className="hidden text-right lg:table-cell">ROI</TH>
                <TH className="hidden text-right lg:table-cell">ROAS</TH>
                <TH className="text-right">MUSE invoiced</TH>
                <TH className="pr-5 text-right">Outstanding</TH>
              </TR>
            </THead>
            <TBody>
              {clients.map(({ client, campaigns, m, b }) => (
                <TR key={client.id}>
                  <TD className="pl-5">
                    <Link href={`/finance/clients/${client.id}`} className="font-medium hover:text-gold">{client.name}</Link>
                    <div className="text-xs text-muted">{campaigns} {campaigns === 1 ? "campaign" : "campaigns"}</div>
                  </TD>
                  <TD className="tabular text-right text-[13px]">{formatMoney(m.netRevenue, base)}</TD>
                  <TD className="tabular hidden text-right text-[13px] md:table-cell">{formatMoney(m.totalInvestment, base)}</TD>
                  <TD className={cn("tabular text-right text-[13px]", m.profit.isNegative() && "text-danger")}>{formatMoney(m.profit, base)}</TD>
                  <TD className="tabular hidden text-right text-[13px] lg:table-cell">{fmtPct(m.roi)}</TD>
                  <TD className="tabular hidden text-right text-[13px] lg:table-cell">{fmtMultiple(m.roas)}</TD>
                  <TD className="tabular text-right text-[13px]">{formatMoney(b.invoiced, base)}</TD>
                  <TD className="tabular pr-5 text-right text-[13px]">
                    <span className={b.overdue > 0 ? "text-danger" : undefined}>{formatMoney(b.outstanding, base)}</span>
                    {b.overdue > 0 && <div className="text-[11px] text-danger">{b.overdue} overdue</div>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <SourceNote>
        Campaign revenue and investment cover entries linked to a campaign. MUSE invoiced counts invoices issued in the period;
        outstanding is the current open balance, whatever the period. The two are never added together.
      </SourceNote>
    </div>
  );
}
