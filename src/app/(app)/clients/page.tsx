import type { Metadata } from "next";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ClientStatusBadge } from "@/components/shared/status";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox, SortHeader } from "@/components/shared/list-controls";
import { daysBetween, formatDate, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import { listClients, parseClientListParams } from "@/features/clients/queries";
import { CLIENT_STATUSES } from "@/features/clients/schema";
import { NewClientButton } from "@/features/clients/client-buttons";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("clients.read");
  const params = parseClientListParams(await searchParams);
  const [{ rows, total, pageSize }, options] = await Promise.all([listClients(ctx, params), getQuickCreateOptions(ctx)]);
  const filtered = Boolean(params.q || params.status || params.manager);
  const today = isoDateInTz(new Date(), ctx.organization.timezone);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Operations"
        title="Clients"
        description="Client relationships, contracts and history in one place."
        actions={ctx.permissions.has("clients.write") ? <NewClientButton options={options} /> : null}
      />
      <FilterBar>
        <SearchBox placeholder="Search name, industry, contact or email" className="sm:w-80" />
        <FilterSelect label="Status" param="status" allLabel="All statuses (excl. archived)" options={CLIENT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
        <FilterSelect label="Account manager" param="manager" allLabel="Any account manager" options={options.members.map((m) => ({ value: m.id, label: m.name }))} />
        <ClearFilters params={["q", "status", "manager"]} />
      </FilterBar>

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={filtered ? "No clients match these filters" : "No clients yet"}
            description={filtered ? "Try a different search or clear the filters." : "Add your first client to start tracking projects, campaigns and billing."}
            action={!filtered && ctx.permissions.has("clients.write") ? <NewClientButton options={options} /> : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH className="pl-5"><SortHeader label="Client" column="name" sort={params.sort} dir={params.dir} /></TH>
                  <TH><SortHeader label="Status" column="status" sort={params.sort} dir={params.dir} /></TH>
                  <TH className="hidden md:table-cell">Account manager</TH>
                  <TH className="hidden lg:table-cell">Primary contact</TH>
                  <TH className="text-right">Projects</TH>
                  <TH className="hidden md:table-cell"><SortHeader label="Since" column="start_date" sort={params.sort} dir={params.dir} /></TH>
                  <TH className="hidden xl:table-cell pr-5"><SortHeader label="Contract ends" column="contract_end_date" sort={params.sort} dir={params.dir} /></TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((c) => {
                  const left = c.contract_end_date ? daysBetween(today, c.contract_end_date) : null;
                  const ending = left !== null && left >= 0 && left <= 30;
                  return (
                    <TR key={c.id} className="relative">
                      <TD className="pl-5">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={c.name} src={c.logo_url} size={30} className="rounded-md" />
                          <div className="min-w-0">
                            <Link href={`/clients/${c.id}`} className="block truncate text-[13px] font-medium after:absolute after:inset-0 hover:text-gold">
                              {c.name}
                            </Link>
                            <p className="truncate text-xs text-muted">{c.industry || "—"}</p>
                          </div>
                        </div>
                      </TD>
                      <TD><ClientStatusBadge status={c.status} /></TD>
                      <TD className="hidden text-[13px] text-muted md:table-cell">{c.account_manager?.full_name || "Unassigned"}</TD>
                      <TD className="hidden text-[13px] lg:table-cell">
                        <span className="block truncate">{c.primary_contact_name || "—"}</span>
                        {c.email && <span className="block truncate text-xs text-muted">{c.email}</span>}
                      </TD>
                      <TD className="tabular text-right text-[13px]">{c.projects?.[0]?.count ?? 0}</TD>
                      <TD className="tabular hidden text-[13px] text-muted md:table-cell">{formatDate(c.start_date)}</TD>
                      <TD className={`tabular hidden pr-5 text-[13px] xl:table-cell ${ending ? "text-warning" : "text-muted"}`} title={ending ? `Ends in ${left} day${left === 1 ? "" : "s"}` : undefined}>
                        {formatDate(c.contract_end_date)}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={params.page} pageSize={pageSize} total={total} />
          </>
        )}
      </Card>
    </div>
  );
}
