import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, CircleDashed, PlugZap, XCircle } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { platformName as PLATFORM_NAME, isPlatform } from "@/lib/integrations/types";
import type { SearchParams } from "@/lib/list-params";
import { getAdAccounts, getCampaignOptions, getConnections, getSetupStatus } from "@/features/automations/queries";
import { CONNECTION_STATUS_TONE, OAUTH_ERRORS, SYNC_STATUS_TONE } from "@/features/automations/schema";
import { AccountClientSelect, AccountSelectToggle, ConnectionActions } from "@/features/automations/integration-controls";

export const metadata: Metadata = { title: "Integrations" };

const PLATFORM_NOTE: Record<string, string> = {
  meta: "Meta Marketing API · needs a Meta app with Marketing API access and the ads_read permission.",
  google: "Google Ads API · needs an OAuth client and an approved developer token.",
  tiktok: "TikTok Business API · needs an approved TikTok for Business developer app.",
};

function first(v: string | string[] | undefined) { return Array.isArray(v) ? v[0] : v; }

export default async function SettingsIntegrationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("integrations.manage");
  const sp = await searchParams;
  const tz = ctx.organization.timezone;
  const setup = getSetupStatus();
  const [connections, accounts, { clients }] = await Promise.all([getConnections(ctx), getAdAccounts(ctx), getCampaignOptions(ctx)]);
  const connected = first(sp.connected);
  const error = first(sp.error);
  const serverReady = setup.encryptionKey && setup.serviceRole;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Settings" title="Integrations"
        description="Connect Meta, Google Ads and TikTok ad accounts. Tokens are encrypted on the server and never reach the browser."
        actions={<Button variant="secondary" asChild><Link href="/finance/integrations">Advertising data</Link></Button>} />

      {connected && isPlatform(connected) && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-success/30 bg-success-soft px-3 py-2 text-[13px] text-success">
          <CheckCircle2 className="size-4" aria-hidden /> {PLATFORM_NAME[connected]} connected. Choose which ad accounts to sync below.
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <XCircle className="size-4" aria-hidden /> {OAUTH_ERRORS[error] ?? "The connection did not complete. Try again."}
        </p>
      )}

      <Card>
        <CardHeader className="flex-col gap-1">
          <CardTitle>Server setup</CardTitle>
          <CardDescription>Values live in server environment variables only; this page shows which are missing, never their contents.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-[13px] sm:grid-cols-3">
          <SetupItem ok={setup.encryptionKey} label="Token encryption key" detail="INTEGRATIONS_ENCRYPTION_KEY" />
          <SetupItem ok={setup.serviceRole} label="Server database access" detail="SUPABASE_SERVICE_ROLE_KEY" />
          <SetupItem ok={setup.cronSecret} label="Scheduled sync secret" detail="CRON_SECRET (daily imports, retries, alerts)" />
        </CardContent>
      </Card>

      <section aria-labelledby="platforms" className="flex flex-col gap-3">
        <h2 id="platforms" className="text-sm font-semibold">Platforms</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {setup.platforms.map((p) => {
            const mine = connections.filter((c) => c.platform === p.platform && c.status !== "disconnected");
            const ready = serverReady && p.missing.length === 0;
            return (
              <Card key={p.platform}>
                <CardHeader className="flex-col gap-1">
                  <CardTitle className="flex w-full items-center justify-between gap-2">
                    {PLATFORM_NAME[p.platform]}
                    {mine.some((c) => c.status === "connected") ? <Badge tone="success" dot>Connected</Badge>
                      : ready ? <Badge tone="neutral">Not connected</Badge> : <Badge tone="warning">Not configured</Badge>}
                  </CardTitle>
                  <CardDescription>{PLATFORM_NOTE[p.platform]}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-[13px]">
                  {p.missing.length > 0 && (
                    <div className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-warning">
                      Missing on the server: {p.missing.map((m) => <code key={m} className="mr-1 font-mono text-[12px]">{m}</code>)}
                    </div>
                  )}
                  <div>
                    <p className="text-subtle">Redirect URI to register with {PLATFORM_NAME[p.platform]}</p>
                    <code className="mt-1 block break-all rounded bg-surface-2 px-2 py-1 font-mono text-[12px] text-muted">{p.redirectUri}</code>
                  </div>
                  {ready ? (
                    <Button asChild className="self-start">
                      <a href={`/api/integrations/${p.platform}/connect`}><PlugZap /> {mine.length ? "Connect another login" : `Connect ${PLATFORM_NAME[p.platform]}`}</a>
                    </Button>
                  ) : (
                    <Button disabled className="self-start"><PlugZap /> Connect</Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="connections" className="flex flex-col gap-3">
        <h2 id="connections" className="text-sm font-semibold">Connections</h2>
        {connections.length === 0 ? (
          <EmptyState compact icon={PlugZap} title="No platforms connected"
            description="Nothing is synced until a platform login is authorized. AgencyOS never shows a platform as connected without a successful authorization." />
        ) : (
          <Card><CardContent className="p-0">
            <Table>
              <THead><TR><TH>Platform</TH><TH>Login</TH><TH>Status</TH><TH>Access expires</TH><TH>Connected</TH><TH className="text-right">Actions</TH></TR></THead>
              <TBody>
                {connections.map((c) => (
                  <TR key={c.id}>
                    <TD className="font-medium">{PLATFORM_NAME[c.platform]}</TD>
                    <TD>{c.external_user_name ?? c.external_user_id}<div className="text-[12px] text-subtle">ID {c.external_user_id}</div></TD>
                    <TD>
                      <Badge tone={CONNECTION_STATUS_TONE[c.status]} dot>{humanize(c.status)}</Badge>
                      {c.last_error && c.status !== "connected" && <div className="mt-1 max-w-64 text-[12px] text-danger">{c.last_error}</div>}
                    </TD>
                    <TD className="tabular text-muted">{c.token_expires_at ? formatInTz(c.token_expires_at, tz, "date") : "—"}</TD>
                    <TD className="tabular text-muted">{formatInTz(c.connected_at, tz, "date")}{c.connected_by_name ? ` · ${c.connected_by_name}` : ""}</TD>
                    <TD className="text-right"><div className="flex justify-end"><ConnectionActions id={c.id} platform={c.platform} status={c.status} label={`${PLATFORM_NAME[c.platform]} (${c.external_user_name ?? c.external_user_id})`} /></div></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent></Card>
        )}
      </section>

      <section aria-labelledby="accounts" className="flex flex-col gap-3">
        <div>
          <h2 id="accounts" className="text-sm font-semibold">Ad accounts</h2>
          <p className="text-[13px] text-muted">Only accounts switched on are synced. Assigning a client limits campaign mapping to that client&apos;s campaigns.</p>
        </div>
        {accounts.length === 0 ? (
          <EmptyState compact icon={CircleDashed} title="No ad accounts yet" description="Accounts appear here after a platform login is connected." />
        ) : (
          <Card><CardContent className="p-0">
            <Table>
              <THead><TR><TH>Account</TH><TH>Platform</TH><TH>Currency</TH><TH>Client</TH><TH>Sync</TH><TH>Last sync</TH></TR></THead>
              <TBody>
                {accounts.map((a) => {
                  const conn = connections.find((c) => c.id === a.connection_id);
                  return (
                    <TR key={a.id}>
                      <TD><span className="font-medium">{a.name}</span><div className="text-[12px] text-subtle">{a.external_account_id}{a.account_status ? ` · ${humanize(a.account_status)}` : ""}</div></TD>
                      <TD>{PLATFORM_NAME[a.platform]}{conn && conn.status !== "connected" && <div className="flex items-center gap-1 text-[12px] text-warning"><AlertTriangle className="size-3" aria-hidden />Login {conn.status}</div>}</TD>
                      <TD className="tabular">{a.currency ?? "—"}</TD>
                      <TD><AccountClientSelect id={a.id} clientId={a.client_id} clients={clients} name={a.name} /></TD>
                      <TD><AccountSelectToggle id={a.id} selected={a.is_selected} name={a.name} /></TD>
                      <TD className="tabular text-muted">
                        {a.last_synced_at ? formatInTz(a.last_synced_at, tz, "datetime") : "Never"}
                        {a.last_sync_status && <div><Badge tone={SYNC_STATUS_TONE[a.last_sync_status] ?? "neutral"}>{humanize(a.last_sync_status)}</Badge></div>}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </CardContent></Card>
        )}
      </section>
    </div>
  );
}

function SetupItem({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-surface-2 px-3 py-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="Set" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Missing" />}
      <div><div className="font-medium">{label}</div><code className="font-mono text-[11px] text-subtle">{detail}</code></div>
    </div>
  );
}
