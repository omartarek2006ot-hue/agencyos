import type { Metadata } from "next";
import Link from "next/link";
import { formatInTz } from "@/lib/tz";
import { ScrollText, ChevronLeft, ChevronRight } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { humanize } from "@/lib/utils";

export const metadata: Metadata = { title: "Audit Logs" };

const PAGE_SIZE = 50;
const TABLES = ["clients", "projects", "tasks", "calendar_events", "invoices", "payments", "organization_members", "organizations"];

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string; table?: string }> }) {
  const ctx = await requireContext("audit.read");
  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const table = TABLES.includes(sp.table ?? "") ? sp.table! : undefined;
  const supabase = await createClient();
  let q = supabase
    .from("audit_logs")
    .select("id, table_name, record_id, action, changed_fields, created_at, new_data, old_data, actor:profiles(full_name, email)", { count: "exact" })
    .eq("organization_id", ctx.organization.id)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (table) q = q.eq("table_name", table);
  const { data, count, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as {
    id: number; table_name: string; record_id: string | null; action: string; changed_fields: string[] | null;
    created_at: string; new_data: Record<string, unknown> | null; old_data: Record<string, unknown> | null;
    actor: { full_name: string; email: string } | null;
  }[];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const href = (p: number) => `/settings/audit?page=${p}${table ? `&table=${table}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Settings"
        title="Audit Logs"
        description="An immutable record of every change, written by the database. Entries cannot be edited or deleted from the application."
        actions={
          <form className="flex items-center gap-2">
            <NativeSelect name="table" defaultValue={table ?? ""} aria-label="Filter by record type" className="w-48">
              <option value="">All record types</option>
              {TABLES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </NativeSelect>
            <Button type="submit" variant="secondary">Filter</Button>
          </form>
        }
      />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={ScrollText} title="No audit entries" description="Changes to records will be listed here." />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">When</TH>
                <TH>Who</TH>
                <TH>Action</TH>
                <TH>Record</TH>
                <TH className="pr-5">Changed fields</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => {
                const row = r.new_data ?? r.old_data;
                const label = row?.["name"] ?? row?.["title"] ?? row?.["invoice_number"] ?? (r.table_name === "organization_members" ? humanize(String(row?.["role"] ?? "")) : undefined);
                return (
                  <TR key={r.id}>
                    <TD className="tabular pl-5 text-[13px] whitespace-nowrap text-muted">{formatInTz(r.created_at, ctx.organization.timezone, "datetimeSeconds")}</TD>
                    <TD className="text-[13px]">{r.actor?.full_name || r.actor?.email || <span className="text-subtle">System</span>}</TD>
                    <TD>
                      <Badge tone={r.action === "INSERT" ? "success" : r.action === "DELETE" ? "danger" : "info"}>{r.action.toLowerCase()}</Badge>
                    </TD>
                    <TD className="text-[13px]">
                      {humanize(r.table_name)}
                      {label ? <span className="text-muted"> · {String(label)}</span> : null}
                    </TD>
                    <TD className="max-w-md pr-5 font-mono text-[11px] text-muted">{r.changed_fields?.join(", ") ?? "—"}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-[13px] text-muted">
          Page {page} of {pages}
          <Button asChild variant="secondary" size="icon-sm" aria-disabled={page <= 1} className={page <= 1 ? "pointer-events-none opacity-50" : ""}>
            <Link href={href(page - 1)} aria-label="Previous page"><ChevronLeft /></Link>
          </Button>
          <Button asChild variant="secondary" size="icon-sm" aria-disabled={page >= pages} className={page >= pages ? "pointer-events-none opacity-50" : ""}>
            <Link href={href(page + 1)} aria-label="Next page"><ChevronRight /></Link>
          </Button>
        </div>
      )}
    </div>
  );
}
