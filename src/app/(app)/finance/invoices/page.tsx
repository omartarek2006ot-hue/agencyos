import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, FileText, Hourglass, PencilLine } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { InvoiceStatusBadge } from "@/components/shared/status";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { formatMoney, toDecimal } from "@/lib/money";
import { formatDate, isoDateInTz } from "@/lib/tz";
import type { SearchParams } from "@/lib/list-params";
import { getInvoiceFormOptions, invoiceTotals, listInvoices, parseInvoiceListParams } from "@/features/invoices/queries";
import { INVOICE_STATUSES, INVOICE_STATUS_LABEL } from "@/features/invoices/schema";
import { NewInvoiceButton } from "@/features/invoices/invoice-forms";

export const metadata: Metadata = { title: "Invoices & Payments" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("invoices.read");
  const p = parseInvoiceListParams(await searchParams);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  const canWrite = ctx.permissions.has("invoices.write");
  const [{ rows, total, pageSize }, totals, options] = await Promise.all([
    listInvoices(ctx, p), invoiceTotals(ctx), getInvoiceFormOptions(ctx, today),
  ]);
  const base = ctx.organization.base_currency;
  const filtered = !!(p.q || p.status || p.client);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Invoices & Payments"
        description="MUSE's billing to clients — separate from the advertising spend and sales recorded for campaigns."
        actions={canWrite ? <NewInvoiceButton options={options} /> : null}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0">
        <StatCard label="Outstanding" value={formatMoney(totals.outstanding, base)} hint={`${totals.outstandingCount} open invoice${totals.outstandingCount === 1 ? "" : "s"}`} icon={Hourglass} href="/finance/invoices?status=open" />
        <StatCard label="Overdue" value={formatMoney(totals.overdue, base)} hint={`${totals.overdueCount} past due`} icon={AlertTriangle}
          tone={toDecimal(totals.overdue).isZero() ? "default" : "danger"} href="/finance/invoices?status=overdue" />
        <StatCard label="Drafts" value={totals.drafts} hint="Not yet issued" icon={PencilLine} href="/finance/invoices?status=draft" />
        <StatCard label="Base currency" value={base} hint="Totals converted at each invoice's frozen rate" icon={FileText} />
      </div>
      <FilterBar>
        <SearchBox placeholder="Search invoice number" className="sm:w-56" />
        <FilterSelect label="Status" param="status" allLabel="Any status"
          options={[{ value: "open", label: "Open (unpaid)" }, ...INVOICE_STATUSES.map((s) => ({ value: s, label: INVOICE_STATUS_LABEL[s] }))]} />
        <FilterSelect label="Client" param="client" allLabel="All clients" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
        <ClearFilters params={["q", "status", "client"]} />
      </FilterBar>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={FileText} title={filtered ? "No invoices match these filters" : "No invoices yet"}
            description={filtered ? "Try a different search or clear the filters." : "Create a draft, add line items, then issue it to the client."}
            action={!filtered && canWrite ? <NewInvoiceButton options={options} /> : undefined} />
        ) : (
          <>
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH className="pl-5">Invoice</TH>
                  <TH>Client</TH>
                  <TH>Status</TH>
                  <TH className="hidden md:table-cell">Issued</TH>
                  <TH className="hidden md:table-cell">Due</TH>
                  <TH className="text-right">Total</TH>
                  <TH className="hidden pr-5 text-right sm:table-cell">Balance</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((i) => (
                  <TR key={i.id} className="relative">
                    <TD className="pl-5 font-mono text-[13px]">
                      <Link href={`/finance/invoices/${i.id}`} className="after:absolute after:inset-0 hover:text-gold">{i.invoice_number}</Link>
                    </TD>
                    <TD className="max-w-60">
                      <p className="truncate text-[13px] font-medium">{i.client?.name ?? "—"}</p>
                      {i.project && <p className="truncate text-xs text-muted">{i.project.name}</p>}
                    </TD>
                    <TD><InvoiceStatusBadge status={i.status} /></TD>
                    <TD className="tabular hidden text-[13px] text-muted md:table-cell">{formatDate(i.issue_date)}</TD>
                    <TD className={`tabular hidden text-[13px] md:table-cell ${i.status === "overdue" ? "text-danger" : "text-muted"}`}>{formatDate(i.due_date)}</TD>
                    <TD className="tabular text-right text-[13px]">{formatMoney(i.total, i.currency)}</TD>
                    <TD className="tabular hidden pr-5 text-right text-[13px] sm:table-cell">
                      {["cancelled", "draft"].includes(i.status) ? "—" : formatMoney(i.balance_due, i.currency)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={p.page} pageSize={pageSize} total={total} />
          </>
        )}
      </Card>
    </div>
  );
}
