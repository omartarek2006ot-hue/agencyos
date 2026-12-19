import type { Metadata } from "next";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterSelect } from "@/components/shared/list-controls";
import { cn } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getFinanceOptions } from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { Pairs } from "@/features/finance/dashboard-parts";
import { buildReport, parseReportParams, reportQuery, type ReportSection } from "@/features/finance/report";

export const metadata: Metadata = { title: "Financial Reports" };

const SCOPE_LABEL = { agency: "Agency-wide", client: "Client", campaign: "Campaign" } as const;

function Section({ s }: { s: ReportSection }) {
  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <div>
          <CardTitle>{s.heading}</CardTitle>
          {s.note && <p className="mt-0.5 max-w-3xl text-xs text-muted">{s.note}</p>}
        </div>
      </CardHeader>
      {s.pairs && <CardContent className="max-w-xl"><Pairs rows={s.pairs.map(([k, c]) => [k, c.text])} /></CardContent>}
      {s.table && (s.table.rows.length === 0 ? (
        <CardContent><p className="text-[13px] text-muted">Nothing recorded.</p></CardContent>
      ) : (
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              {s.table.columns.map((c, i) => (
                <TH key={c.label} className={cn(c.align === "right" && "text-right", i === 0 && "pl-5", i === s.table!.columns.length - 1 && "pr-5")}>{c.label}</TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {[...s.table.rows, ...(s.table.total ? [s.table.total] : [])].map((r, ri) => (
              <TR key={ri} className={s.table!.total && ri === s.table!.rows.length ? "font-medium" : undefined}>
                {r.map((c, i) => (
                  <TD key={i} className={cn("text-[13px]", s.table!.columns[i]?.align === "right" && "tabular text-right", i === 0 && "pl-5", i === r.length - 1 && "pr-5")}>{c.text}</TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      ))}
    </Card>
  );
}

export default async function FinanceReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const { scope, id, filters } = parseReportParams(sp, ctx);
  const options = await getFinanceOptions(ctx);
  const needsTarget = scope !== "agency" && !id;
  const report = needsTarget ? null : await buildReport(ctx, scope, id, filters);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Financial Reports"
        description="Agency-wide, client and campaign reports. The preview below is exactly what the PDF and Excel files contain."
        actions={report ? (
          <>
            <Button asChild size="sm" variant="secondary">
              <a href={`/finance/reports/export?${reportQuery(scope, id, filters, "xlsx")}`} download><FileSpreadsheet /> Excel</a>
            </Button>
            <Button asChild size="sm">
              <a href={`/finance/reports/export?${reportQuery(scope, id, filters, "pdf")}`} download><Download /> PDF</a>
            </Button>
          </>
        ) : null}
      />
      <FinanceFilterBar
        range={filters.range}
        options={options}
        show={{ client: scope === "client", campaign: scope === "campaign", platform: false, currency: scope !== "campaign" }}
        lead={<FilterSelect label="Report type" param="scope" allLabel="Agency-wide" className="sm:w-36"
          options={[{ value: "client", label: "Client" }, { value: "campaign", label: "Campaign" }]} />}
      />
      {needsTarget ? (
        <Card><EmptyState icon={FileText} title={`Choose a ${scope}`} description={`Pick the ${scope} for this ${SCOPE_LABEL[scope].toLowerCase()} report using the filter above.`} /></Card>
      ) : !report ? (
        <Card><EmptyState icon={FileText} title="Report not available" description={`That ${scope} was not found or you cannot see it.`} /></Card>
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3 pt-5">
              <div>
                <p className="text-[11px] font-medium tracking-[0.14em] text-gold uppercase">{SCOPE_LABEL[scope]} report</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight">{report.title}</h2>
                {report.subtitle && <p className="text-sm text-muted">{report.subtitle}</p>}
              </div>
              <div className="max-w-2xl"><Pairs rows={report.parameters} /></div>
            </CardContent>
          </Card>
          {report.sections.map((s) => s.heading === "Notes"
            ? <p key={s.heading} className="text-[11px] leading-4 text-subtle">{s.note}</p>
            : <Section key={s.heading} s={s} />)}
        </>
      )}
    </div>
  );
}
