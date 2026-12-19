import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft, Globe, Mail, MapPin, Phone, User, FolderKanban, Megaphone, ExternalLink, StickyNote, Receipt,
} from "lucide-react";
import { requireContext, type SessionContext } from "@/lib/auth/context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { TabNav } from "@/components/shared/tab-nav";
import { ActivityFeed } from "@/components/shared/activity-feed";
import { ClientStatusBadge, InvoiceStatusBadge, PriorityBadge, ProjectStatusBadge } from "@/components/shared/status";
import { StatCard } from "@/components/shared/stat-card";
import { formatMoney } from "@/lib/money";
import { daysBetween, formatDate, isoDateInTz } from "@/lib/tz";
import { humanize } from "@/lib/utils";
import { one, type SearchParams } from "@/lib/list-params";
import { getQuickCreateOptions } from "@/features/dashboard/queries";
import {
  getActivity, getAttachments, getClientFinancials, getClientProjects, getClientRecord, type ClientProjectRow,
} from "@/features/clients/queries";
import { SOCIAL_LABELS, socialHref } from "@/features/clients/schema";
import { ClientActions } from "@/features/clients/client-buttons";
import { ImageUpload } from "@/features/clients/logo-upload";
import { setClientLogo } from "@/features/clients/actions";
import { AttachmentsPanel } from "@/features/attachments/attachments-panel";
import { NewProjectButton } from "@/features/projects/project-buttons";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Client" };
  const ctx = await requireContext("clients.read");
  const client = await getClientRecord(ctx, id);
  return { title: client?.name ?? "Client" };
}

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireContext("clients.read");
  const client = await getClientRecord(ctx, id);
  if (!client) notFound();

  const canFinance = ctx.permissions.has("invoices.read");
  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "projects", label: "Projects" },
    { key: "campaigns", label: "Campaigns" },
    ...(canFinance ? [{ key: "financials", label: "Financials" }] : []),
    { key: "files", label: "Files" },
    { key: "activity", label: "Activity" },
  ];
  const requested = one(await searchParams, "tab") ?? "overview";
  const tab = tabs.some((t) => t.key === requested) ? requested : "overview";

  const [projects, options] = await Promise.all([getClientProjects(ctx, id), getQuickCreateOptions(ctx)]);
  const projectList = projects.filter((p) => p.kind === "project");
  const campaigns = projects.filter((p) => p.kind === "campaign");
  tabs[1] = { ...tabs[1], count: projectList.length } as (typeof tabs)[number];
  tabs[2] = { ...tabs[2], count: campaigns.length } as (typeof tabs)[number];

  const tz = ctx.organization.timezone;
  const today = isoDateInTz(new Date(), tz);
  const canWrite = ctx.permissions.has("clients.write");
  const social = Object.entries(client.social_accounts ?? {}).filter(([, v]) => typeof v === "string" && v);

  return (
    <div className="flex flex-col gap-5">
      <Link href="/clients" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft className="size-3.5" /> All clients
      </Link>

      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <ImageUpload
            name={client.name}
            src={client.logo_url}
            prefix={`${ctx.organization.id}/logos/${client.id}/`}
            canEdit={canWrite}
            label="Change client logo"
            onSave={setClientLogo.bind(null, client.id)}
          />
          <div className="min-w-0">
            <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-gold uppercase">Client</p>
            <h1 className="truncate text-xl font-semibold tracking-tight md:text-[22px]">{client.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <ClientStatusBadge status={client.status} />
              {client.industry && <span>{client.industry}</span>}
              {client.start_date && <span>· Client since {formatDate(client.start_date)}</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ctx.permissions.has("projects.write") && client.status !== "archived" && (
            <NewProjectButton options={options} defaults={{ clientId: client.id }} label="New project" variant="secondary" />
          )}
          <ClientActions client={client} options={options} canWrite={canWrite} canDelete={ctx.permissions.has("clients.delete")} />
        </div>
      </div>

      <TabNav tabs={tabs} active={tab} baseHref={`/clients/${client.id}`} label="Client sections" />

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
              <StatCard label="Active projects" value={String(projects.filter((p) => p.kind === "project" && p.status === "active").length)} icon={FolderKanban} />
              <StatCard label="Active campaigns" value={String(campaigns.filter((p) => p.status === "active").length)} icon={Megaphone} />
              <StatCard label="Open tasks" value={String(projects.filter((p) => !["completed", "cancelled"].includes(p.status)).reduce((n, p) => n + (p.tasks?.[0]?.count ?? 0), 0))} hint="Across open projects" icon={FolderKanban} />
            </div>
            <Card>
              <CardHeader><CardTitle>Contact</CardTitle></CardHeader>
              <CardContent>
                <dl className="grid gap-4 sm:grid-cols-2">
                  <Detail icon={User} label="Primary contact">{client.primary_contact_name}</Detail>
                  <Detail icon={Mail} label="Email">{client.email && <a className="hover:text-gold" href={`mailto:${client.email}`}>{client.email}</a>}</Detail>
                  <Detail icon={Phone} label="Phone">{client.phone && <a className="hover:text-gold" href={`tel:${client.phone.replace(/[^\d+]/g, "")}`}>{client.phone}</a>}</Detail>
                  <Detail icon={Globe} label="Website">
                    {client.website && /^https?:\/\//i.test(client.website) && (
                      <a className="inline-flex items-center gap-1 hover:text-gold" href={client.website} target="_blank" rel="noopener noreferrer nofollow">
                        {client.website.replace(/^https?:\/\//, "").replace(/\/$/, "")} <ExternalLink className="size-3" />
                      </a>
                    )}
                  </Detail>
                  <Detail icon={MapPin} label="Address" className="sm:col-span-2">{client.address && <span className="whitespace-pre-line">{client.address}</span>}</Detail>
                </dl>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Social media</CardTitle></CardHeader>
              <CardContent>
                {social.length === 0 ? (
                  <p className="text-[13px] text-subtle">No social accounts recorded.</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {social.map(([network, value]) => {
                      const href = socialHref(network, value);
                      const label = SOCIAL_LABELS[network as keyof typeof SOCIAL_LABELS] ?? humanize(network);
                      return (
                        <li key={network}>
                          {href ? (
                            <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-[13px] hover:border-border-strong hover:text-gold">
                              <span className="text-muted">{label}</span> {value.replace(/^https?:\/\/(www\.)?/, "")} <ExternalLink className="size-3 text-subtle" />
                            </a>
                          ) : (
                            <span className="inline-flex gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-[13px]"><span className="text-muted">{label}</span> {value}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-2"><StickyNote className="size-4 text-muted" /> Internal notes</CardTitle>
                  <CardDescription>Visible to your team only.</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                {client.notes ? <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-foreground/90">{client.notes}</p> : <p className="text-[13px] text-subtle">No notes yet.</p>}
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader><CardTitle>Account</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div>
                  <p className="text-xs text-muted">Account manager</p>
                  {client.account_manager ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <Avatar name={client.account_manager.full_name || client.account_manager.email} src={client.account_manager.avatar_url} size={26} />
                      <span className="text-[13px] font-medium">{client.account_manager.full_name || client.account_manager.email}</span>
                    </div>
                  ) : <p className="mt-1 text-[13px] text-subtle">Unassigned</p>}
                </div>
                <div>
                  <p className="text-xs text-muted">Services purchased</p>
                  {client.services.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {client.services.map((s) => <Badge key={s} tone="gold">{s}</Badge>)}
                    </div>
                  ) : <p className="mt-1 text-[13px] text-subtle">None recorded</p>}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Contract</CardTitle></CardHeader>
              <CardContent>
                <ContractDetails client={client} today={today} />
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {(tab === "projects" || tab === "campaigns") && (
        <Card>
          <ProjectTable
            rows={tab === "projects" ? projectList : campaigns}
            kind={tab === "projects" ? "project" : "campaign"}
            canSeeBudget={ctx.permissions.has("finance.read")}
            empty={
              <EmptyState
                icon={tab === "projects" ? FolderKanban : Megaphone}
                title={tab === "projects" ? "No projects for this client yet" : "No campaigns for this client yet"}
                action={ctx.permissions.has("projects.write") && client.status !== "archived" ? (
                  <NewProjectButton options={options} defaults={{ clientId: client.id, kind: tab === "projects" ? "project" : "campaign" }} label={tab === "projects" ? "New project" : "New campaign"} />
                ) : undefined}
              />
            }
          />
        </Card>
      )}

      {tab === "financials" && canFinance && <FinancialsTab ctx={ctx} clientId={client.id} />}

      {tab === "files" && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Files</CardTitle>
              <CardDescription>Contracts, brand guidelines and other documents for {client.name}.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <AttachmentsPanel
              entity="client"
              entityId={client.id}
              organizationId={ctx.organization.id}
              items={await getAttachments(ctx, { clientId: client.id })}
              canWrite={canWrite}
              timeZone={tz}
            />
          </CardContent>
        </Card>
      )}

      {tab === "activity" && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Activity history</CardTitle>
              <CardDescription>Changes to this client and its projects, tasks and files you can access.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ActivityFeed items={await getActivity(ctx, { clientId: client.id }, 100)} emptyDescription="Changes to this client will appear here." />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

async function FinancialsTab({ ctx, clientId }: { ctx: SessionContext; clientId: string }) {
  const fin = await getClientFinancials(ctx, clientId);
  if (!fin) return null;
  const s = fin.summary;
  const cur = s.base_currency;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0">
        <StatCard label="Invoiced" value={formatMoney(s.invoiced_base, cur)} hint={`${s.invoice_count} issued invoice${s.invoice_count === 1 ? "" : "s"}`} icon={Receipt} />
        <StatCard label="Collected" value={formatMoney(s.collected_base, cur)} hint={s.last_payment_at ? `Last payment ${formatDate(s.last_payment_at)}` : "No payments yet"} icon={Receipt} />
        <StatCard label="Outstanding" value={formatMoney(s.outstanding_base, cur)} hint={s.draft_count ? `${s.draft_count} draft${s.draft_count === 1 ? "" : "s"} not included` : "Sent and unpaid"} icon={Receipt} />
        <StatCard label="Overdue" value={formatMoney(s.overdue_base, cur)} tone={Number(s.overdue_base) > 0 ? "danger" : undefined} icon={Receipt} />
      </div>
      <p className="text-xs text-subtle">
        MUSE agency billing to this client, in {cur} at the exchange rate frozen on each document. Campaign advertising spend and the client&apos;s sales are kept separate, in <Link href={`/finance/clients/${clientId}`} className="text-gold hover:underline">Client Financials</Link>.
        {s.budgets.length > 0 && <> Project budgets: {s.budgets.map((b) => formatMoney(b.total, b.currency)).join(" · ")}.</>}
      </p>
      <Card>
        <CardHeader><CardTitle>Invoices</CardTitle></CardHeader>
        {fin.invoices.length === 0 ? (
          <EmptyState compact icon={Receipt} title="No invoices yet" description="Invoices for this client will appear here." />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="pl-5">Invoice</TH><TH>Status</TH><TH className="hidden md:table-cell">Project</TH>
                <TH className="hidden sm:table-cell">Issued</TH><TH className="hidden sm:table-cell">Due</TH>
                <TH className="text-right">Total</TH><TH className="pr-5 text-right">Balance</TH>
              </TR>
            </THead>
            <TBody>
              {fin.invoices.map((i) => (
                <TR key={i.id}>
                  <TD className="pl-5 font-mono text-[13px]"><Link href={`/finance/invoices/${i.id}`} className="hover:text-gold">{i.invoice_number}</Link></TD>
                  <TD><InvoiceStatusBadge status={i.status} /></TD>
                  <TD className="hidden text-[13px] text-muted md:table-cell">{i.project?.name ?? "—"}</TD>
                  <TD className="tabular hidden text-[13px] text-muted sm:table-cell">{formatDate(i.issue_date)}</TD>
                  <TD className="tabular hidden text-[13px] text-muted sm:table-cell">{formatDate(i.due_date)}</TD>
                  <TD className="tabular text-right text-[13px]">{formatMoney(i.total, i.currency)}</TD>
                  <TD className="tabular pr-5 text-right text-[13px]">{i.status === "cancelled" ? "—" : formatMoney(i.balance_due, i.currency)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Detail({ icon: Icon, label, children, className }: { icon: React.ElementType; label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex gap-2.5 ${className ?? ""}`}>
      <Icon className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="mt-0.5 break-words text-[13px]">{children || <span className="text-subtle">—</span>}</dd>
      </div>
    </div>
  );
}

function ContractDetails({ client, today }: { client: NonNullable<Awaited<ReturnType<typeof getClientRecord>>>; today: string }) {
  if (!client.contract_type && !client.contract_value && !client.contract_start_date && !client.contract_end_date) {
    return <p className="text-[13px] text-subtle">No contract details recorded.</p>;
  }
  const left = client.contract_end_date ? daysBetween(today, client.contract_end_date) : null;
  return (
    <dl className="grid grid-cols-2 gap-3 text-[13px]">
      <div><dt className="text-xs text-muted">Type</dt><dd className="mt-0.5">{client.contract_type ? humanize(client.contract_type) : "—"}</dd></div>
      <div><dt className="text-xs text-muted">Value</dt><dd className="tabular mt-0.5">{client.contract_value ? formatMoney(client.contract_value, client.contract_currency ?? "EGP") : "—"}</dd></div>
      <div><dt className="text-xs text-muted">Start</dt><dd className="tabular mt-0.5">{formatDate(client.contract_start_date)}</dd></div>
      <div><dt className="text-xs text-muted">End</dt><dd className="tabular mt-0.5">{formatDate(client.contract_end_date)}</dd></div>
      {left !== null && (
        <div className="col-span-2">
          {left < 0 ? <Badge tone="danger">Ended {-left} day{left === -1 ? "" : "s"} ago</Badge>
            : left <= 30 ? <Badge tone="warning">Ends in {left} day{left === 1 ? "" : "s"}</Badge>
            : <Badge tone="success">Active · {left} days left</Badge>}
        </div>
      )}
    </dl>
  );
}

function ProjectTable({ rows, kind, canSeeBudget, empty }: { rows: ClientProjectRow[]; kind: "project" | "campaign"; canSeeBudget: boolean; empty: React.ReactNode }) {
  if (rows.length === 0) return <>{empty}</>;
  return (
    <Table>
      <THead>
        <TR className="hover:bg-transparent">
          <TH className="pl-5">{kind === "project" ? "Project" : "Campaign"}</TH>
          <TH>Status</TH>
          <TH className="hidden sm:table-cell">Priority</TH>
          <TH className="hidden md:table-cell">Dates</TH>
          {canSeeBudget && <TH className="hidden text-right lg:table-cell">Budget</TH>}
          <TH className="pr-5 text-right">Tasks</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((p) => (
          <TR key={p.id} className="relative">
            <TD className="pl-5">
              <Link href={`/projects/${p.id}`} className="block truncate text-[13px] font-medium after:absolute after:inset-0 hover:text-gold">{p.name}</Link>
              <p className="truncate text-xs text-muted">{p.type === "other" && p.custom_type ? p.custom_type : humanize(p.type)}</p>
            </TD>
            <TD><ProjectStatusBadge status={p.status} /></TD>
            <TD className="hidden sm:table-cell"><PriorityBadge priority={p.priority} /></TD>
            <TD className="tabular hidden text-[13px] text-muted md:table-cell">{formatDate(p.start_date, "short")} – {formatDate(p.end_date)}</TD>
            {canSeeBudget && <TD className="tabular hidden text-right text-[13px] lg:table-cell">{p.budget ? formatMoney(p.budget, p.currency) : "—"}</TD>}
            <TD className="tabular pr-5 text-right text-[13px]">{p.tasks?.[0]?.count ?? 0}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
