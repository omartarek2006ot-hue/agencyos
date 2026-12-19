import type { Metadata } from "next";
import { Download, Receipt } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { InvoiceStatusBadge } from "@/components/shared/status";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/tz";
import { formatMoney } from "@/lib/money";
import { portalInvoices, requirePortal } from "@/features/portal/queries";

export const metadata: Metadata = { title: "Invoices" };

export default async function PortalInvoicesPage() {
  const { ctx } = await requirePortal();
  const rows = await portalInvoices(ctx);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Invoices</h1>
        <p className="mt-1 text-sm text-muted">Invoices issued to you by {ctx.organization.name}. Download any invoice as a PDF.</p>
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={Receipt} title="No invoices yet" />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>Invoice</TH>
                <TH>Issued</TH>
                <TH>Due</TH>
                <TH className="text-right">Total</TH>
                <TH className="text-right">Balance due</TH>
                <TH>Status</TH>
                <TH className="w-10"><span className="sr-only">Download</span></TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((i) => (
                <TR key={i.id}>
                  <TD className="tabular font-medium">{i.invoice_number}</TD>
                  <TD className="tabular whitespace-nowrap">{formatDate(i.issue_date)}</TD>
                  <TD className={`tabular whitespace-nowrap ${i.status === "overdue" ? "text-danger" : ""}`}>{formatDate(i.due_date)}</TD>
                  <TD className="tabular text-right whitespace-nowrap">{formatMoney(i.total, i.currency)}</TD>
                  <TD className="tabular text-right whitespace-nowrap">{i.status === "cancelled" ? "—" : formatMoney(i.balance_due, i.currency)}</TD>
                  <TD><InvoiceStatusBadge status={i.status} /></TD>
                  <TD>
                    <Button asChild size="icon-sm" variant="ghost">
                      <a href={`/portal/invoices/${i.id}/pdf`} aria-label={`Download ${i.invoice_number} as PDF`}><Download /></a>
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
