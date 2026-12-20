import type { Metadata } from "next";
import Link from "next/link";
import { FileUp, Paperclip, Receipt, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { TabNav } from "@/components/shared/tab-nav";
import { FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { one, type SearchParams } from "@/lib/list-params";
import { entryOptions, getFinanceOptions, listExpenses, listRates, listRevenues, parseLedgerParams } from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { RecordExpenseButton, RecordRevenueButton } from "@/features/finance/entry-forms";
import { ExpenseRowActions, RevenueRowActions } from "@/features/finance/entry-actions";
import { AttributionBadge, ExpensePaymentBadge, VerificationBadge } from "@/features/finance/badges";
import { AddRateButton, RatesTable } from "@/features/finance/rates-panel";
import {
  ATTRIBUTION_LABEL, ATTRIBUTION_STATUSES, CATEGORY_LABEL, EXPENSE_CATEGORIES, EXPENSE_PAYMENT_STATUSES, PLATFORM_LABEL,
  REVENUE_SOURCE_LABEL, VERIFICATION_LABEL, VERIFICATION_STATUSES, type AdPlatform,
} from "@/features/finance/schema";

export const metadata: Metadata = { title: "Revenue & Expenses" };

const TABS = [
  { key: "revenue", label: "Revenue" },
  { key: "expenses", label: "Expenses" },
  { key: "rates", label: "Currency rates" },
] as const;

function Original({ amount, currency, base, baseCurrency }: { amount: string; currency: string; base: string; baseCurrency: string }) {
  return (
    <div className="text-right">
      <div className="tabular text-[13px]">{formatMoney(amount, currency)}</div>
      {currency !== baseCurrency && <div className="tabular text-[11px] text-subtle">≈ {formatMoney(base, baseCurrency)}</div>}
    </div>
  );
}

export default async function LedgerPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === one(sp, "tab"))?.key ?? "revenue";
  const p = parseLedgerParams(sp, ctx);
  const canWrite = ctx.permissions.has("finance.write");
  const base = ctx.organization.base_currency;
  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const options = await getFinanceOptions(ctx);
  const entry = entryOptions(ctx, options);

  const [revenues, expenses, rates] = await Promise.all([
    tab === "revenue" ? listRevenues(ctx, p) : null,
    tab === "expenses" ? listExpenses(ctx, p) : null,
    tab === "rates" ? listRates(ctx) : null,
  ]);

  const voidedToggle = (
    <FilterSelect label="Entry state" param="voided" allLabel="Active entries" className="sm:w-36" options={[{ value: "1", label: "Voided entries" }]} />
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Revenue & Expenses"
        description="The financial ledger. Entries keep their original currency and a frozen exchange rate; amounts are never overwritten — corrections, refunds and voids are recorded alongside them."
        actions={canWrite ? (
          <>
            <Button variant="ghost" asChild><Link href="/finance/integrations?tab=imports"><FileUp /> Import file</Link></Button>
            <RecordExpenseButton options={entry} variant="secondary" />
            <RecordRevenueButton options={entry} />
          </>
        ) : null}
      />
      <TabNav label="Ledger sections" baseHref="/finance/ledger" active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.label }))} />

      {tab === "revenue" && revenues && (
        <>
          <FinanceFilterBar range={p.range} options={options} extra={
            <>
              <SearchBox placeholder="Search order ref or description" className="sm:w-60" />
              <FilterSelect label="Attribution" param="attribution" allLabel="Any attribution" className="sm:w-40"
                options={ATTRIBUTION_STATUSES.map((s) => ({ value: s, label: ATTRIBUTION_LABEL[s] }))} />
              <FilterSelect label="Verification" param="verification" allLabel="Any verification" className="sm:w-40"
                options={VERIFICATION_STATUSES.map((s) => ({ value: s, label: VERIFICATION_LABEL[s] }))} />
              {voidedToggle}
            </>
          } />
          <Card>
            {revenues.rows.length === 0 ? (
              <EmptyState icon={Wallet} title={p.voided ? "No voided revenue" : "No revenue in this view"}
                description="Revenue is the client's sales attributed to campaigns. Try a wider date range or clear the filters."
                action={canWrite && !p.voided ? <RecordRevenueButton options={entry} /> : undefined} />
            ) : (
              <>
                <Table>
                  <THead>
                    <TR className="hover:bg-transparent">
                      <TH className="pl-5">Date</TH>
                      <TH>Client · campaign</TH>
                      <TH className="hidden lg:table-cell">Source</TH>
                      <TH className="hidden md:table-cell">Status</TH>
                      <TH className="text-right">Gross</TH>
                      <TH className="hidden text-right sm:table-cell">Refunds</TH>
                      <TH className="text-right">Net ({base})</TH>
                      <TH className="w-12 pr-5"><span className="sr-only">Actions</span></TH>
                    </TR>
                  </THead>
                  <TBody>
                    {revenues.rows.map((r) => {
                      const gross = toDecimal(r.amount).plus(toDecimal(r.adjustment_total)).toFixed(2);
                      return (
                        <TR key={r.id} className={r.voided_at ? "opacity-60" : undefined}>
                          <TD className="tabular pl-5 text-[13px] whitespace-nowrap text-muted">{formatDate(r.revenue_date)}</TD>
                          <TD className="max-w-72">
                            <p className="truncate text-[13px] font-medium">
                              {r.client ? <Link href={`/finance/clients/${r.client.id}`} className="hover:text-gold">{r.client.name}</Link> : "—"}
                            </p>
                            <p className="truncate text-xs text-muted">
                              {r.campaign ? <Link href={`/finance/campaigns/${r.campaign.id}`} className="hover:text-gold">{r.campaign.name}</Link> : "No campaign"}
                              {r.order_reference && <> · {r.order_reference}</>}
                            </p>
                            {r.voided_at && <p className="text-xs text-danger">Voided: {r.void_reason}</p>}
                          </TD>
                          <TD className="hidden text-[13px] text-muted lg:table-cell">
                            {REVENUE_SOURCE_LABEL[r.source as keyof typeof REVENUE_SOURCE_LABEL] ?? humanize(r.source)}
                            {r.ad_platform && <span className="block text-xs text-subtle">via {PLATFORM_LABEL[r.ad_platform as AdPlatform]}</span>}
                          </TD>
                          <TD className="hidden md:table-cell">
                            <div className="flex flex-wrap gap-1"><VerificationBadge status={r.verification_status} /><AttributionBadge status={r.attribution_status} /></div>
                          </TD>
                          <TD className="tabular text-right text-[13px]">
                            {formatMoney(gross, r.currency)}
                            {!toDecimal(r.adjustment_total).isZero() && <span className="block text-[11px] text-subtle">corrected</span>}
                          </TD>
                          <TD className="tabular hidden text-right text-[13px] text-muted sm:table-cell">{toDecimal(r.refunds_total).isZero() ? "—" : formatMoney(r.refunds_total, r.currency)}</TD>
                          <TD className="tabular text-right text-[13px] font-medium">{formatMoney(r.net_base, base)}</TD>
                          <TD className="pr-5"><RevenueRowActions row={r} canWrite={canWrite} today={today} timeZone={tz} /></TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
                <Pagination page={p.page} pageSize={revenues.pageSize} total={revenues.total} />
              </>
            )}
          </Card>
        </>
      )}

      {tab === "expenses" && expenses && (
        <>
          <FinanceFilterBar range={p.range} options={options} extra={
            <>
              <SearchBox placeholder="Search description or vendor" className="sm:w-60" />
              <FilterSelect label="Category" param="category" allLabel="All categories" className="sm:w-40"
                options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))} />
              <FilterSelect label="Scope" param="scope" allLabel="Clients & internal" className="sm:w-40"
                options={[{ value: "client", label: "Client expenses" }, { value: "internal", label: "MUSE internal" }]} />
              <FilterSelect label="Payment status" param="payment" allLabel="Any payment status" className="sm:w-40"
                options={EXPENSE_PAYMENT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
              {voidedToggle}
            </>
          } />
          <Card>
            {expenses.rows.length === 0 ? (
              <EmptyState icon={Receipt} title={p.voided ? "No voided expenses" : "No expenses in this view"}
                description="Campaign costs, client costs and MUSE's internal expenses. Try a wider date range or clear the filters."
                action={canWrite && !p.voided ? <RecordExpenseButton options={entry} /> : undefined} />
            ) : (
              <>
                <Table>
                  <THead>
                    <TR className="hover:bg-transparent">
                      <TH className="pl-5">Date</TH>
                      <TH>Description</TH>
                      <TH className="hidden md:table-cell">Category</TH>
                      <TH className="hidden lg:table-cell">Borne by</TH>
                      <TH className="hidden sm:table-cell">Payment</TH>
                      <TH className="text-right">Amount</TH>
                      <TH className="w-12 pr-5"><span className="sr-only">Actions</span></TH>
                    </TR>
                  </THead>
                  <TBody>
                    {expenses.rows.map((r) => (
                      <TR key={r.id} className={r.voided_at ? "opacity-60" : undefined}>
                        <TD className="tabular pl-5 text-[13px] whitespace-nowrap text-muted">{formatDate(r.expense_date)}</TD>
                        <TD className="max-w-80">
                          <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                            <span className="truncate">{r.description}</span>
                            {r.receipt_name && <Paperclip className="size-3.5 shrink-0 text-subtle" aria-label="Receipt attached" />}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {r.client ? <Link href={`/finance/clients/${r.client.id}`} className="hover:text-gold">{r.client.name}</Link> : <span className="text-gold">MUSE internal</span>}
                            {r.campaign && <> · <Link href={`/finance/campaigns/${r.campaign.id}`} className="hover:text-gold">{r.campaign.name}</Link></>}
                            {r.vendor && <> · {r.vendor}</>}
                          </p>
                          {r.voided_at && <p className="text-xs text-danger">Voided: {r.void_reason}</p>}
                        </TD>
                        <TD className="hidden text-[13px] md:table-cell">
                          {CATEGORY_LABEL[r.category]}
                          {r.ad_platform && <span className="block text-xs text-subtle">{PLATFORM_LABEL[r.ad_platform as AdPlatform]}</span>}
                        </TD>
                        <TD className="hidden lg:table-cell">{r.paid_by === "agency" ? <Badge tone="gold">MUSE</Badge> : <Badge>Client</Badge>}</TD>
                        <TD className="hidden sm:table-cell"><ExpensePaymentBadge status={r.payment_status} /></TD>
                        <TD>
                          <Original amount={r.net_amount} currency={r.currency} base={r.amount_base} baseCurrency={base} />
                          {!toDecimal(r.adjustment_total).isZero() && <span className="block text-right text-[11px] text-subtle">corrected</span>}
                        </TD>
                        <TD className="pr-5"><ExpenseRowActions row={r} canWrite={canWrite} today={today} timeZone={tz} organizationId={ctx.organization.id} /></TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <Pagination page={p.page} pageSize={expenses.pageSize} total={expenses.total} />
              </>
            )}
          </Card>
        </>
      )}

      {tab === "rates" && rates && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
            <p className="text-[13px] text-muted">Base currency: <span className="font-medium text-foreground">{base}</span> (always 1).</p>
            {canWrite && <AddRateButton currencies={options.currencies} baseCurrency={base} today={today} />}
          </div>
          <RatesTable rows={rates} baseCurrency={base} canWrite={canWrite} />
        </Card>
      )}
    </div>
  );
}
