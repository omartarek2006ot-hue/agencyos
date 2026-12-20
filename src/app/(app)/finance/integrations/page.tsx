import type { Metadata } from "next";
import Link from "next/link";
import { CircleDashed, FileSpreadsheet, History, Link2, PlugZap } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { TabNav } from "@/components/shared/tab-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import Decimal from "decimal.js";
import { FilterSelect } from "@/components/shared/list-controls";
import { formatMoney } from "@/lib/money";
import { getFinanceOptions, parseFinanceFilters } from "@/features/finance/queries";
import { FinanceFilterBar } from "@/features/finance/finance-filters";
import { PLATFORM_LABEL } from "@/features/finance/schema";
import { getAttributionReport, getAttributionSettings } from "@/features/attribution/queries";
import { ATTRIBUTION_MODELS, MODEL_LABEL, type AttributionModel } from "@/features/attribution/schema";
import { AttributionSettingsButton } from "@/features/attribution/settings-form";
import { formatInTz, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { platformName as PLATFORM_NAME } from "@/lib/integrations/types";
import type { SearchParams } from "@/lib/list-params";
import { getAdAccounts, getCampaignOptions, getExternalCampaigns, getSyncRuns } from "@/features/automations/queries";
import { SYNC_STATUS_TONE } from "@/features/automations/schema";
import { AccountSyncButtons, MappingControl } from "@/features/automations/integration-controls";
import { ImportWizard } from "@/features/imports/import-wizard";
import { getImportBatches, importKinds } from "@/features/imports/queries";
import { IMPORT_KIND_LABEL } from "@/lib/imports/validate";

export const metadata: Metadata = { title: "Advertising Integrations" };

const TABS = ["accounts", "mapping", "attribution", "imports", "history"] as const;
type Tab = (typeof TABS)[number];
function first(v: string | string[] | undefined) { return Array.isArray(v) ? v[0] : v; }

export default async function FinanceIntegrationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("finance.read");
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(first(sp.tab) ?? "") ? (first(sp.tab) as Tab) : "accounts";
  const tz = ctx.organization.timezone;
  const canSync = ctx.permissions.has("finance.write") || ctx.permissions.has("integrations.manage");
  const canManage = ctx.permissions.has("integrations.manage");
  const accounts = await getAdAccounts(ctx);
  const selected = accounts.filter((a) => a.is_selected);

  const today = isoDateInTz(new Date(), tz);
  const monthAgo = new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Financial Intelligence" title="Advertising Integrations"
        description="Platform-reported results from Meta, Google Ads and TikTok. They are stored exactly as each platform reports them and kept separate from AgencyOS-calculated figures and client-verified sales."
        actions={canManage ? <Button variant="secondary" asChild><Link href="/settings/integrations"><PlugZap /> Manage connections</Link></Button> : undefined} />
      <TabNav label="Advertising integrations" baseHref="/finance/integrations" active={tab}
        tabs={[{ key: "accounts", label: "Accounts", count: selected.length }, { key: "mapping", label: "Campaign mapping" }, { key: "attribution", label: "Attribution" }, { key: "imports", label: "File imports" }, { key: "history", label: "Sync history" }]} />

      {tab === "accounts" && (
        selected.length === 0 ? (
          <EmptyState icon={CircleDashed} title="No ad accounts are syncing"
            description={accounts.length ? "Switch on the accounts to sync in Settings › Integrations." : "No platform is connected yet. Nothing here is imported until a real platform login is authorized."}
            action={canManage ? <Button asChild><Link href="/settings/integrations">Open Settings › Integrations</Link></Button> : undefined} />
        ) : (
          <div className="grid gap-4">
            {selected.map((a) => (
              <Card key={a.id}>
                <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{a.name}</span>
                      <Badge tone="neutral">{PLATFORM_NAME[a.platform]}</Badge>
                      {a.last_sync_status && <Badge tone={SYNC_STATUS_TONE[a.last_sync_status] ?? "neutral"} dot>{humanize(a.last_sync_status)}</Badge>}
                    </div>
                    <p className="mt-1 text-[13px] text-muted">
                      {a.external_account_id} · {a.currency ?? "currency unknown"} · {a.client_name ?? "any client"} ·{" "}
                      <Link className="text-gold hover:underline" href={`/finance/integrations?tab=mapping&account=${a.id}`}>{a.mapped} of {a.campaigns} campaigns mapped</Link>
                    </p>
                    <p className="text-[12px] text-subtle">Last synced: {a.last_synced_at ? formatInTz(a.last_synced_at, tz, "datetime") : "never"}</p>
                    {a.campaigns > 0 && a.mapped === 0 && <p className="mt-1 text-[12px] text-warning">Map at least one campaign; results for unmapped campaigns are not imported.</p>}
                  </div>
                  <AccountSyncButtons id={a.id} name={a.name} canSync={canSync} defaultRange={{ from: monthAgo, to: today }} />
                </CardContent>
              </Card>
            ))}
          </div>
        )
      )}

      {tab === "mapping" && <MappingTab accountId={first(sp.account)} accounts={accounts} canEdit={canSync} />}
      {tab === "attribution" && <AttributionTab />}
      {tab === "imports" && <ImportsTab kind={first(sp.kind)} />}
      {tab === "history" && <HistoryTab tz={tz} />}
    </div>
  );

  async function MappingTab({ accountId, accounts, canEdit }: { accountId?: string; accounts: typeof selected; canEdit: boolean }) {
    const account = accounts.find((a) => a.id === accountId) ?? null;
    const [rows, { campaigns }] = await Promise.all([getExternalCampaigns(ctx, account?.id), getCampaignOptions(ctx)]);
    const byAccount = new Map(accounts.map((a) => [a.id, a]));
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="max-w-2xl text-[13px] text-muted">
            Link each platform campaign to one AgencyOS campaign. One AgencyOS campaign can collect several platform campaigns. Names are never
            matched automatically: two platform campaigns with the same name stay separate until you map them.
          </p>
          <FilterSelect label="Ad account" param="account" allLabel="All accounts" className="sm:w-64"
            options={accounts.map((a) => ({ value: a.id, label: `${a.name} · ${PLATFORM_NAME[a.platform]}` }))} />
        </div>
        {rows.length === 0 ? (
          <EmptyState compact icon={Link2} title="No platform campaigns yet" description="Campaigns appear after a synced account's campaigns are refreshed." />
        ) : (
          <Card><CardContent className="p-0">
            <Table>
              <THead><TR><TH>Platform campaign</TH><TH>Account</TH><TH>Status</TH><TH>AgencyOS campaign</TH></TR></THead>
              <TBody>
                {rows.map((r) => {
                  const acct = byAccount.get(r.account_id);
                  const options = campaigns.filter((c) => !acct?.client_id || c.client_id === acct.client_id)
                    .map((c) => ({ id: c.id, label: `${c.name} · ${c.client_name}` }));
                  return (
                    <TR key={r.id}>
                      <TD><span className="font-medium">{r.name}</span><div className="text-[12px] text-subtle">ID {r.external_campaign_id}{r.objective ? ` · ${humanize(r.objective.toLowerCase())}` : ""}</div></TD>
                      <TD className="text-muted">{acct?.name ?? "—"}<div className="text-[12px] text-subtle">{PLATFORM_NAME[r.platform]}</div></TD>
                      <TD>{r.status ? <Badge tone="neutral">{humanize(r.status.toLowerCase())}</Badge> : "—"}</TD>
                      <TD><MappingControl externalId={r.id} externalName={r.name} mappingId={r.mapping_id} campaignName={r.campaign_name} options={options} canEdit={canEdit} /></TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </CardContent></Card>
        )}
      </div>
    );
  }

  async function AttributionTab() {
    const f = parseFinanceFilters(sp, ctx);
    const base = ctx.organization.base_currency;
    const [options, saved] = await Promise.all([getFinanceOptions(ctx), getAttributionSettings(ctx, f.client)]);
    const viewModel = (ATTRIBUTION_MODELS as readonly string[]).includes(first(sp.model) ?? "") ? (first(sp.model) as AttributionModel) : saved.model;
    const report = await getAttributionReport(ctx, { range: f.range, clientId: f.client, settings: { ...saved, model: viewModel } });
    const clientName = f.client ? options.clients.find((c) => c.id === f.client)?.name : undefined;
    const money = (v: Decimal | string | null) => (v === null ? "Not reported" : formatMoney(v.toString(), base));
    const totalAttributed = report.rows.reduce((a, r) => a.plus(r.attributedValue), new Decimal(0));
    const totalClient = report.rows.reduce((a, r) => a.plus(r.clientReported), new Decimal(0));
    const totalVerified = report.rows.reduce((a, r) => a.plus(r.clientVerified), new Decimal(0));
    return (
      <div className="flex flex-col gap-4">
        <FinanceFilterBar range={f.range} options={options} show={{ client: true }}
          extra={<FilterSelect label="Attribution model" param="model" allLabel={`${MODEL_LABEL[saved.model]} (saved)`} className="sm:w-48"
            options={ATTRIBUTION_MODELS.filter((m) => m !== saved.model).map((m) => ({ value: m, label: MODEL_LABEL[m] }))} />} />
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 text-[13px] md:flex-row md:items-start md:justify-between">
            <div className="flex max-w-3xl flex-col gap-1.5 text-muted">
              <p><span className="font-medium text-foreground">Three separate views of revenue, never added together.</span>{" "}
                <b className="font-medium text-foreground">Platform-reported</b> is what each ad platform claims; platforms often claim the same sale, so their totals overlap.{" "}
                <b className="font-medium text-foreground">AgencyOS attributed</b> splits each imported conversion once over its ad touches ({MODEL_LABEL[viewModel]}, {saved.click_window_days}-day click, {saved.view_window_days}-day view).{" "}
                <b className="font-medium text-foreground">Client-reported sales</b> come from the ledger; only the verified part is confirmed.</p>
              <p className="text-subtle">All values in {base}. {report.conversionsTotal === 0 ? "No conversions have been imported yet, so AgencyOS attribution is empty: import conversions with their touchpoints under File imports." : `${report.conversionsTotal} conversions recorded in total.`}</p>
            </div>
            {ctx.permissions.has("finance.write") && (
              <AttributionSettingsButton clientId={f.client} clientName={clientName} inherited={saved.inherited}
                initial={{ model: saved.model, clickWindowDays: String(saved.click_window_days), viewWindowDays: String(saved.view_window_days),
                  positionFirstPct: String(Number(saved.position_first_pct)), positionLastPct: String(Number(saved.position_last_pct)), notes: saved.notes ?? "" }} />
            )}
          </CardContent>
        </Card>
        {report.rows.length === 0 && !report.unattributed ? (
          <EmptyState compact icon={Link2} title="Nothing to compare in this range" description="Campaign sales, platform results or imported conversions appear here once recorded." />
        ) : (
          <Card><CardContent className="p-0">
            <Table>
              <THead><TR>
                <TH>Campaign</TH><TH>Platform-reported value</TH><TH className="text-right">AgencyOS attributed</TH>
                <TH className="text-right">Client-reported sales</TH><TH className="text-right">Verified</TH><TH className="text-right">Platform claim ÷ sales</TH>
              </TR></THead>
              <TBody>
                {report.rows.map((r) => {
                  const ratio = r.platformClaimed && !r.clientReported.isZero() ? r.platformClaimed.div(r.clientReported) : null;
                  return (
                    <TR key={r.campaignId}>
                      <TD><Link href={`/finance/campaigns/${r.campaignId}`} className="font-medium hover:text-gold">{r.campaignName}</Link><div className="text-[12px] text-subtle">{r.clientName}</div></TD>
                      <TD>
                        {r.platforms.length === 0 ? <span className="text-subtle">No platform data</span> : (
                          <ul className="flex flex-col gap-0.5 text-[13px]">
                            {r.platforms.map((p) => (
                              <li key={p.platform} className="tabular"><span className="text-muted">{PLATFORM_LABEL[p.platform]}:</span> {p.reportedValue === null ? <span className="text-subtle">value not reported</span> : money(p.reportedValue)}</li>
                            ))}
                            {r.platforms.length > 1 && r.platformClaimed && <li className="text-[12px] text-subtle">Claims overlap; do not add them up.</li>}
                          </ul>
                        )}
                      </TD>
                      <TD className="tabular text-right">{r.attributedValue.isZero() ? <span className="text-subtle">—</span> : money(r.attributedValue)}
                        {!r.attributedConversions.isZero() && <div className="text-[12px] text-subtle">{r.attributedConversions.toDecimalPlaces(2).toString()} conv.</div>}
                      </TD>
                      <TD className="tabular text-right">{money(r.clientReported)}</TD>
                      <TD className="tabular text-right text-muted">{money(r.clientVerified)}</TD>
                      <TD className="tabular text-right">
                        {ratio === null ? <span className="text-subtle">N/A</span>
                          : <span className={ratio.greaterThan(1) ? "text-warning" : undefined}>{ratio.toDecimalPlaces(2).toFixed(2)}×</span>}
                        {ratio?.greaterThan(1) && <div className="text-[12px] text-warning">Platforms claim more than was sold</div>}
                      </TD>
                    </TR>
                  );
                })}
                {report.unattributed && (
                  <TR>
                    <TD><span className="font-medium">Not attributed</span><div className="text-[12px] text-subtle">Conversions with no ad touch inside the windows</div></TD>
                    <TD />
                    <TD className="tabular text-right">{money(report.unattributed.value)}<div className="text-[12px] text-subtle">{report.unattributed.conversions.toString()} conv.</div></TD>
                    <TD /><TD /><TD />
                  </TR>
                )}
                <TR className="border-t border-border-strong font-medium">
                  <TD>Total</TD>
                  <TD className="text-[12px] font-normal text-subtle">Not totalled (overlapping claims)</TD>
                  <TD className="tabular text-right">{money(totalAttributed.plus(report.unattributed?.value ?? 0))}</TD>
                  <TD className="tabular text-right">{money(totalClient)}</TD>
                  <TD className="tabular text-right">{money(totalVerified)}</TD>
                  <TD />
                </TR>
              </TBody>
            </Table>
          </CardContent></Card>
        )}
      </div>
    );
  }

  async function ImportsTab({ kind }: { kind?: string }) {
    const batches = await getImportBatches(ctx);
    const canImport = ctx.permissions.has("finance.write");
    return (
      <div className="flex flex-col gap-6">
        {canImport ? (
          <ImportWizard kinds={importKinds()} initialKind={kind} timezone={tz} baseCurrency={ctx.organization.base_currency} />
        ) : (
          <p className="text-[13px] text-muted">Importing files needs permission to record financial data.</p>
        )}
        <section aria-labelledby="recent-imports" className="flex flex-col gap-2">
          <h2 id="recent-imports" className="text-sm font-semibold">Recent imports</h2>
          {batches.length === 0 ? (
            <EmptyState compact icon={FileSpreadsheet} title="No files imported yet" description="Each import is recorded here with what was saved and skipped." />
          ) : (
            <Card><CardContent className="p-0">
              <Table>
                <THead><TR><TH>File</TH><TH>Type</TH><TH className="text-right">Saved</TH><TH className="text-right">Already recorded</TH><TH>Imported</TH></TR></THead>
                <TBody>
                  {batches.map((b) => (
                    <TR key={b.id}>
                      <TD className="font-medium">{b.file_name}</TD>
                      <TD>{IMPORT_KIND_LABEL[b.kind as keyof typeof IMPORT_KIND_LABEL] ?? b.kind}</TD>
                      <TD className="tabular text-right">{b.inserted_count}</TD>
                      <TD className="tabular text-right text-muted">{b.skipped_count}</TD>
                      <TD className="tabular text-muted">{formatInTz(b.created_at, tz, "datetime")}{b.created_by_name ? ` · ${b.created_by_name}` : ""}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </CardContent></Card>
          )}
        </section>
      </div>
    );
  }

  async function HistoryTab({ tz }: { tz: string }) {
    const runs = await getSyncRuns(ctx, { limit: 50 });
    if (runs.length === 0) return <EmptyState compact icon={History} title="No syncs yet" description="Every sync, retry and error is recorded here." />;
    return (
      <div className="flex flex-col gap-2">
        {runs.map((r) => (
          <details key={r.id} className="group rounded-lg border border-border bg-surface">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13px]">
              <Badge tone={SYNC_STATUS_TONE[r.status] ?? "neutral"} dot>{humanize(r.status)}</Badge>
              <span className="font-medium">{humanize(r.kind)}</span>
              <span className="text-muted">{r.account_name ?? PLATFORM_NAME[r.platform]}</span>
              {r.date_from && <span className="tabular text-subtle">{r.date_from} → {r.date_to}</span>}
              <span className="text-subtle">{humanize(r.trigger)}{r.requested_by_name ? ` · ${r.requested_by_name}` : ""}{r.attempt > 1 ? ` · attempt ${r.attempt}/${r.max_attempts}` : ""}</span>
              <span className="ml-auto tabular text-subtle">{formatInTz(r.started_at, tz, "datetime")}</span>
            </summary>
            <div className="border-t border-border px-4 py-3 text-[13px]">
              <p className="tabular text-muted">Inserted {r.rows_inserted} · updated {r.rows_updated} · unchanged {r.rows_unchanged} · skipped {r.rows_skipped}</p>
              {r.error_message && <p className="mt-1 text-danger">{r.error_message}</p>}
              {r.next_retry_at && r.status === "failed" && <p className="mt-1 text-warning">Automatic retry scheduled for {formatInTz(r.next_retry_at, tz, "datetime")}.</p>}
              {r.logs.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1 font-mono text-[12px]">
                  {r.logs.map((l) => (
                    <li key={l.id} className={l.level === "error" ? "text-danger" : l.level === "warning" ? "text-warning" : "text-muted"}>
                      <span className="text-subtle">{formatInTz(l.created_at, tz, "time")}</span> {l.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        ))}
      </div>
    );
  }
}
