import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Decimal } from "decimal.js";
import type { SessionContext } from "@/lib/auth/context";
import type { Permission } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { resolveDateRange, type DateRange } from "@/lib/date-range";
import { isoDateInTz, todayInTz } from "@/lib/tz";
import { campaignMetrics, sumCampaigns, STATUS_LABEL, agencyPosition, type CampaignRollupRow } from "@/lib/finance/calc";
import { getAgencySummary, getCampaignRollup, getMonthlyTrend, getExpenseBreakdown } from "@/features/finance/queries";
import { getDashboard } from "@/features/dashboard/queries";
import { listTeam, parseTeamParams } from "@/features/team/queries";
import { getProject, getProjectPlan } from "@/features/projects/queries";
import { invoiceTotals } from "@/features/invoices/queries";
import { getAlerts } from "@/features/alerts/queries";
import { getAdAccounts, getConnections, getSetupStatus } from "@/features/automations/queries";
import { computeForecast, getCampaignPacing, getScheduledCollections } from "@/features/forecast/queries";
import { forecastParamsSchema } from "@/features/forecast/schema";
import { PLATFORMS, platformName } from "@/lib/integrations/types";

/**
 * The assistant's only way to see AgencyOS data. Every tool:
 *  - is read-only,
 *  - runs with the signed-in user's own Supabase session, so row-level security
 *    applies exactly as it does in the app,
 *  - is offered to the model only when the user holds its permission, and is
 *    checked again before it runs,
 *  - returns figures exactly as AgencyOS computes them (decimal strings in the
 *    organization's base currency, ratios already calculated, "N/A" where a
 *    denominator is zero), so the model never has to calculate money itself.
 */

export type ToolResult = {
  /** What the model reads. */
  data: unknown;
  /** One line for the person: what was read. */
  summary: string;
  /** Where to see the same data in the app. */
  href?: string;
};

type ToolDef<S extends z.ZodTypeAny> = {
  name: string;
  description: string;
  /** Any one of these lets the user call the tool. */
  permissions: Permission[];
  input: S;
  schema: Record<string, unknown>;
  run: (ctx: SessionContext, input: z.output<S>) => Promise<ToolResult>;
};

function def<S extends z.ZodTypeAny>(d: ToolDef<S>) { return d; }

// --- Helpers -------------------------------------------------------------------------

const PERIODS = ["7d", "30d", "90d", "mtd", "last_month", "qtd", "ytd", "12m"] as const;
const period = { type: "string", enum: [...PERIODS], description: "Date range: 7d, 30d, 90d, mtd (this month), last_month, qtd (this quarter), ytd, 12m (last 12 months)." };
const nullableId = (what: string) => ({ type: ["string", "null"], description: `${what} ID (a UUID from another tool's result), or null for all.` });
const uuidOrNull = z.uuid().nullable();

function range(ctx: SessionContext, p: (typeof PERIODS)[number]): DateRange {
  return resolveDateRange({ range: p }, todayInTz(ctx.organization.timezone), "30d");
}
const periodOut = (r: DateRange) => ({ from: r.from, to: r.to, label: r.label });
const money = (d: Decimal) => d.toFixed(2);
const ratio = (d: Decimal | null, dp = 2) => (d === null ? "N/A" : d.toDecimalPlaces(dp).toFixed(dp));
const has = (ctx: SessionContext, p: Permission) => ctx.permissions.has(p);

function metricsOut(m: ReturnType<typeof campaignMetrics>) {
  return {
    net_revenue: money(m.netRevenue),
    gross_revenue: money(m.grossRevenue),
    refunds: money(m.refunds),
    attributed_revenue: money(m.attributedRevenue),
    verified_revenue: money(m.verifiedRevenue),
    ad_spend: money(m.costs.adSpend),
    production: money(m.costs.production),
    influencer: money(m.costs.influencer),
    agency_fees: money(m.costs.agencyFees),
    other_costs: money(m.costs.other),
    total_investment: money(m.totalInvestment),
    profit: money(m.profit),
    roi_pct: ratio(m.roi, 1),
    roas: ratio(m.roas),
    profit_margin_pct: ratio(m.profitMargin, 1),
    approved_budget: m.hasBudget ? money(m.approvedBudget) : "No budget set",
    budget_used_pct: ratio(m.budgetUtilization, 1),
    performance: STATUS_LABEL[m.status],
  };
}

// --- Tools ---------------------------------------------------------------------------

const agencyOverview = def({
  name: "agency_overview",
  description: "Agency-wide snapshot for a period: clients, projects and tasks counts, upcoming deadlines, team load, and (if the user may see billing) invoiced, collected and outstanding amounts. Use for general questions about how the agency is doing.",
  permissions: ["dashboard.view"],
  input: z.object({ period: z.enum(PERIODS) }),
  schema: { type: "object", properties: { period }, required: ["period"], additionalProperties: false },
  async run(ctx, { period: p }) {
    const r = range(ctx, p);
    const { summary: s } = await getDashboard(ctx, r);
    return {
      summary: `Agency overview, ${r.label.toLowerCase()}`,
      href: "/dashboard",
      data: {
        period: periodOut(r), today: s.today, currency: s.base_currency,
        clients: s.clients, projects: s.projects, tasks: s.tasks,
        billing: has(ctx, "invoices.read") ? {
          collected_in_period: s.billing.collected_in_range, invoiced_in_period: s.billing.invoiced_in_range,
          outstanding: s.billing.outstanding, overdue: s.billing.overdue, outstanding_invoices: s.billing.outstanding_count,
        } : "Not available to this user",
        upcoming_deadlines: s.deadlines.slice(0, 15).map((d) => ({ kind: d.kind, title: d.title, date: d.date, status: d.status, priority: d.priority, client: d.client, assignee: d.assignee })),
        team_load: s.workload.map((w) => ({ name: w.name, open: w.open, in_progress: w.in_progress, overdue: w.overdue, estimated_hours: w.estimated_hours, weekly_capacity_hours: w.capacity_hours, available: w.available })),
      },
    };
  },
});

const listClientsTool = def({
  name: "list_clients",
  description: "Clients with their IDs, status, industry, account manager and number of active projects. Use to find a client's ID before calling other tools.",
  permissions: ["clients.read"],
  input: z.object({ status: z.enum(["lead", "onboarding", "active", "paused", "churned", "archived", "all"]), search: z.string().max(100).nullable() }),
  schema: {
    type: "object", additionalProperties: false, required: ["status", "search"],
    properties: {
      status: { type: "string", enum: ["lead", "onboarding", "active", "paused", "churned", "archived", "all"] },
      search: { type: ["string", "null"], description: "Part of the client's name, or null." },
    },
  },
  async run(ctx, { status, search }) {
    const supabase = await createClient();
    let q = supabase.from("clients")
      .select("id, name, status, industry, services, start_date, manager:profiles!clients_account_manager_id_fkey(full_name), projects(id, status)")
      .eq("organization_id", ctx.organization.id).order("name").limit(200);
    if (status !== "all") q = q.eq("status", status);
    if (search) q = q.ilike("name", `%${search.replace(/[%_,()]/g, " ")}%`);
    const { data, error } = await q;
    if (error) throw new Error(`Could not load clients: ${error.message}`);
    const rows = (data ?? []) as unknown as { id: string; name: string; status: string; industry: string | null; services: string[] | null; start_date: string | null; manager: { full_name: string } | null; projects: { status: string }[] }[];
    return {
      summary: `${rows.length} client${rows.length === 1 ? "" : "s"}${status === "all" ? "" : ` (${status})`}`,
      href: "/clients",
      data: rows.map((c) => ({
        id: c.id, name: c.name, status: c.status, industry: c.industry, services: c.services ?? [], since: c.start_date,
        account_manager: c.manager?.full_name ?? null, active_projects: c.projects.filter((p) => p.status === "active").length,
      })),
    };
  },
});

const campaignPerformance = def({
  name: "campaign_performance",
  description: "Financial results per campaign for a period, worst profit first: revenue, costs by type, profit, ROI, ROAS, margin, approved budget and how much of it is used, and a performance label (Over budget, Loss-making, Below plan, On track, No activity). Includes totals. Use for profitability, poor performance and budget overruns. ROAS uses attributed revenue; verified revenue is what the client confirmed.",
  permissions: ["finance.read"],
  input: z.object({ period: z.enum(PERIODS), client_id: uuidOrNull, campaign_id: uuidOrNull }),
  schema: {
    type: "object", additionalProperties: false, required: ["period", "client_id", "campaign_id"],
    properties: { period, client_id: nullableId("Client"), campaign_id: nullableId("Campaign") },
  },
  async run(ctx, { period: p, client_id, campaign_id }) {
    const r = range(ctx, p);
    const rows = await getCampaignRollup(ctx, { range: r, client: client_id ?? undefined, campaign: campaign_id ?? undefined });
    const list = rows.map((row) => ({ row, m: campaignMetrics(row) })).sort((a, b) => a.m.profit.comparedTo(b.m.profit));
    const active = list.filter(({ m }) => m.status !== "no_activity");
    return {
      summary: `Campaign financials, ${r.label.toLowerCase()} (${rows.length} campaign${rows.length === 1 ? "" : "s"})`,
      href: `/finance/campaigns${campaign_id ? `/${campaign_id}` : ""}`,
      data: {
        period: periodOut(r), currency: ctx.organization.base_currency,
        note: "Amounts are in the base currency, already converted at recorded exchange rates. 'N/A' means the ratio has no denominator (e.g. no ad spend).",
        campaigns: list.slice(0, 40).map(({ row, m }) => ({
          campaign_id: row.campaign_id, campaign: row.campaign_name, client: row.client_name, client_id: row.client_id, status: row.status,
          start_date: row.start_date, end_date: row.end_date, orders: row.orders, unverified_sales: row.unverified_count, ...metricsOut(m),
        })),
        omitted_campaigns: Math.max(0, list.length - 40),
        campaigns_without_activity: list.length - active.length,
        totals: metricsOut(sumCampaigns(rows as CampaignRollupRow[])),
      },
    };
  },
});

const financeSummary = def({
  name: "finance_summary",
  description: "Agency or single-client finances for a period: campaign totals (revenue, costs, profit), MUSE's own billing (invoiced, collected, outstanding, overdue), agency expenses, cost breakdown by category, and the monthly trend. Use for client performance summaries and financial reports.",
  permissions: ["finance.read"],
  input: z.object({ period: z.enum(PERIODS), client_id: uuidOrNull }),
  schema: {
    type: "object", additionalProperties: false, required: ["period", "client_id"],
    properties: { period, client_id: nullableId("Client") },
  },
  async run(ctx, { period: p, client_id }) {
    const r = range(ctx, p);
    const f = { range: r, client: client_id ?? undefined };
    const [rows, agency, trend, breakdown] = await Promise.all([
      getCampaignRollup(ctx, f), getAgencySummary(ctx, f), getMonthlyTrend(ctx, f), getExpenseBreakdown(ctx, f),
    ]);
    const pos = agencyPosition(agency);
    const clientName = client_id ? rows[0]?.client_name ?? null : null;
    return {
      summary: `${client_id ? `${clientName ?? "Client"} finances` : "Agency finances"}, ${r.label.toLowerCase()}`,
      href: client_id ? `/finance/clients/${client_id}` : "/finance",
      data: {
        period: periodOut(r), currency: ctx.organization.base_currency, client: clientName,
        campaign_totals: metricsOut(sumCampaigns(rows)),
        campaigns: rows.length,
        muse_billing: {
          invoiced: agency.invoiced, collected: agency.collected, outstanding: agency.outstanding, outstanding_invoices: agency.outstanding_count,
          overdue: agency.overdue, overdue_invoices: agency.overdue_count,
          agency_paid_expenses: agency.agency_expenses, internal_expenses: agency.internal_expenses, unpaid_expenses: agency.unpaid_expenses,
          agency_profit: money(pos.profit), agency_margin_pct: ratio(pos.margin, 1), collection_rate_pct: ratio(pos.collectionRate, 1),
        },
        cost_breakdown: breakdown.map((b) => ({ category: b.category, scope: b.scope, paid_by: b.paid_by, amount: b.amount, entries: b.entries })),
        monthly_trend: trend,
      },
    };
  },
});

const financialAlerts = def({
  name: "financial_alerts",
  description: "Open and acknowledged financial alerts (budget warnings and overruns, low ROAS, losses, overdue invoices, unverified revenue, platforms claiming more sales than recorded, failed syncs, expiring logins).",
  permissions: ["finance.read"],
  input: z.object({}),
  schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const alerts = await getAlerts(ctx, "active");
    return {
      summary: `${alerts.length} open financial alert${alerts.length === 1 ? "" : "s"}`,
      href: "/finance/alerts",
      data: alerts.slice(0, 50).map((a) => ({ kind: a.kind, severity: a.severity, title: a.title, message: a.message, status: a.status, since: a.first_detected_at })),
    };
  },
});

const invoicesSummary = def({
  name: "invoices_summary",
  description: "MUSE's invoices to clients: outstanding and overdue totals in the base currency, draft count, and the overdue and unpaid invoices with client, due date and balance in the invoice's own currency.",
  permissions: ["invoices.read"],
  input: z.object({ client_id: uuidOrNull }),
  schema: { type: "object", properties: { client_id: nullableId("Client") }, required: ["client_id"], additionalProperties: false },
  async run(ctx, { client_id }) {
    const supabase = await createClient();
    await supabase.rpc("refresh_overdue_invoices", { org: ctx.organization.id });
    let q = supabase.from("invoices")
      .select("id, invoice_number, status, issue_date, due_date, currency, total:total::text, balance_due:balance_due::text, client:clients(id, name)")
      .eq("organization_id", ctx.organization.id).in("status", ["sent", "partially_paid", "overdue"]).order("due_date").limit(60);
    if (client_id) q = q.eq("client_id", client_id);
    const [totals, { data, error }] = await Promise.all([invoiceTotals(ctx), q]);
    if (error) throw new Error(`Could not load invoices: ${error.message}`);
    const rows = (data ?? []) as unknown as { invoice_number: string; status: string; issue_date: string; due_date: string; currency: string; total: string; balance_due: string; client: { id: string; name: string } | null }[];
    return {
      summary: `Unpaid invoices${client_id ? ` for ${rows[0]?.client?.name ?? "the client"}` : ""} (${rows.length})`,
      href: "/finance/invoices",
      data: {
        base_currency: ctx.organization.base_currency,
        agency_totals: client_id ? "Totals below are agency-wide" : undefined,
        outstanding_base: totals.outstanding, outstanding_count: totals.outstandingCount, overdue_base: totals.overdue, overdue_count: totals.overdueCount, drafts: totals.drafts,
        unpaid: rows.map((i) => ({ number: i.invoice_number, client: i.client?.name ?? null, status: i.status, issued: i.issue_date, due: i.due_date, currency: i.currency, total: i.total, balance_due: i.balance_due })),
      },
    };
  },
});

const teamWorkload = def({
  name: "team_workload",
  description: "Each team member's workload: open and overdue tasks, estimated hours due in the next 7 days against weekly capacity (load %), tasks without estimates, active projects, availability.",
  permissions: ["team.read"],
  input: z.object({}),
  schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const { rows, today } = await listTeam(ctx, { ...parseTeamParams({}), sort: "workload", dir: "desc" });
    return {
      summary: `Workload for ${rows.length} team member${rows.length === 1 ? "" : "s"}`,
      href: "/team?sort=workload&dir=desc",
      data: {
        today,
        members: rows.map((m) => ({
          name: m.profile?.full_name || m.profile?.email, job_title: m.job_title, department: m.department, availability: m.availability,
          weekly_capacity_hours: String(m.weekly_capacity_hours), open_tasks: m.workload.openTasks, overdue_tasks: m.workload.overdue,
          hours_due_next_7_days: String(m.workload.dueSoonHours), load_pct: m.workload.loadPct === null ? "N/A" : String(m.workload.loadPct),
          tasks_without_estimate: m.workload.unestimated, active_projects: m.workload.activeProjects,
        })),
      },
    };
  },
});

const listTasksTool = def({
  name: "list_tasks",
  description: "Tasks filtered by state (open, overdue, blocked, due_this_week, completed_recently), optionally for one project, client or assignee. Up to 60, soonest due first.",
  permissions: ["tasks.read"],
  input: z.object({
    state: z.enum(["open", "overdue", "blocked", "due_this_week", "completed_recently"]),
    project_id: uuidOrNull, client_id: uuidOrNull, assignee_id: uuidOrNull,
  }),
  schema: {
    type: "object", additionalProperties: false, required: ["state", "project_id", "client_id", "assignee_id"],
    properties: {
      state: { type: "string", enum: ["open", "overdue", "blocked", "due_this_week", "completed_recently"] },
      project_id: nullableId("Project"), client_id: nullableId("Client"), assignee_id: nullableId("Team member (user)"),
    },
  },
  async run(ctx, { state, project_id, client_id, assignee_id }) {
    const supabase = await createClient();
    const today = isoDateInTz(new Date(), ctx.organization.timezone);
    const week = new Date(`${today}T00:00:00Z`); week.setUTCDate(week.getUTCDate() + 7);
    let q = supabase.from("tasks")
      .select("id, title, status, priority, due_date, estimated_hours:estimated_hours::text, completed_at, project:projects(id, name), client:clients(name), assignee:profiles!tasks_assignee_id_fkey(id, full_name)")
      .eq("organization_id", ctx.organization.id).limit(60);
    if (state === "completed_recently") q = q.eq("status", "completed").order("completed_at", { ascending: false });
    else {
      q = q.neq("status", "completed").order("due_date", { ascending: true, nullsFirst: false });
      if (state === "overdue") q = q.lt("due_date", today);
      if (state === "blocked") q = q.eq("status", "blocked");
      if (state === "due_this_week") q = q.gte("due_date", today).lte("due_date", week.toISOString().slice(0, 10));
    }
    if (project_id) q = q.eq("project_id", project_id);
    if (client_id) q = q.eq("client_id", client_id);
    if (assignee_id) q = q.eq("assignee_id", assignee_id);
    const { data, error } = await q;
    if (error) throw new Error(`Could not load tasks: ${error.message}`);
    const rows = (data ?? []) as unknown as { id: string; title: string; status: string; priority: string; due_date: string | null; estimated_hours: string | null; completed_at: string | null; project: { id: string; name: string } | null; client: { name: string } | null; assignee: { id: string; full_name: string } | null }[];
    return {
      summary: `${rows.length} ${state.replace(/_/g, " ")} task${rows.length === 1 ? "" : "s"}`,
      href: `/tasks?status=${state === "blocked" ? "blocked" : "open"}${state === "overdue" ? "&due=overdue" : ""}`,
      data: {
        today,
        tasks: rows.map((t) => ({
          title: t.title, status: t.status, priority: t.priority, due: t.due_date, estimated_hours: t.estimated_hours,
          completed_at: t.completed_at, project: t.project?.name ?? null, project_id: t.project?.id ?? null, client: t.client?.name ?? null,
          assignee: t.assignee?.full_name ?? "Unassigned", assignee_id: t.assignee?.id ?? null,
        })),
      },
    };
  },
});

const listProjectsTool = def({
  name: "list_projects",
  description: "Projects and campaigns with IDs, client, type, status, priority, dates and owner. Use to find a project's ID.",
  permissions: ["projects.read"],
  input: z.object({ status: z.enum(["planning", "active", "on_hold", "completed", "cancelled", "all"]), client_id: uuidOrNull, search: z.string().max(100).nullable() }),
  schema: {
    type: "object", additionalProperties: false, required: ["status", "client_id", "search"],
    properties: {
      status: { type: "string", enum: ["planning", "active", "on_hold", "completed", "cancelled", "all"] },
      client_id: nullableId("Client"), search: { type: ["string", "null"], description: "Part of the name, or null." },
    },
  },
  async run(ctx, { status, client_id, search }) {
    const supabase = await createClient();
    let q = supabase.from("projects")
      .select("id, name, kind, type, status, priority, start_date, end_date, client:clients(id, name), owner:profiles!projects_owner_id_fkey(full_name)")
      .eq("organization_id", ctx.organization.id).order("start_date", { ascending: false, nullsFirst: false }).limit(100);
    if (status !== "all") q = q.eq("status", status);
    if (client_id) q = q.eq("client_id", client_id);
    if (search) q = q.ilike("name", `%${search.replace(/[%_,()]/g, " ")}%`);
    const { data, error } = await q;
    if (error) throw new Error(`Could not load projects: ${error.message}`);
    const rows = (data ?? []) as unknown as { id: string; name: string; kind: string; type: string; status: string; priority: string; start_date: string | null; end_date: string | null; client: { id: string; name: string } | null; owner: { full_name: string } | null }[];
    return {
      summary: `${rows.length} project${rows.length === 1 ? "" : "s"}${status === "all" ? "" : ` (${status.replace("_", " ")})`}`,
      href: "/projects",
      data: rows.map((p) => ({ id: p.id, name: p.name, kind: p.kind, type: p.type, status: p.status, priority: p.priority, start: p.start_date, end: p.end_date, client: p.client?.name ?? null, client_id: p.client?.id ?? null, owner: p.owner?.full_name ?? null })),
    };
  },
});

const projectDetails = def({
  name: "project_details",
  description: "One project or campaign in full: description, type, dates, status, owner and team, milestones, deliverables, task counts, and (if the user may see finance) its budget and financial results to date. Use before drafting a campaign brief or report.",
  permissions: ["projects.read"],
  input: z.object({ project_id: z.uuid() }),
  schema: { type: "object", properties: { project_id: { type: "string", description: "Project ID (UUID)." } }, required: ["project_id"], additionalProperties: false },
  async run(ctx, { project_id }) {
    const project = await getProject(ctx, project_id);
    if (!project) return { summary: "Project not found", data: { error: "No project with this ID that this user can see." } };
    const supabase = await createClient();
    const [plan, tasks, rollup] = await Promise.all([
      getProjectPlan(ctx, project_id),
      supabase.from("tasks").select("status, due_date").eq("organization_id", ctx.organization.id).eq("project_id", project_id),
      has(ctx, "finance.read") ? getCampaignRollup(ctx, { range: range(ctx, "12m"), campaign: project_id }, { dates: false }) : Promise.resolve(null),
    ]);
    const today = isoDateInTz(new Date(), ctx.organization.timezone);
    const t = (tasks.data ?? []) as { status: string; due_date: string | null }[];
    const p = project as unknown as Record<string, unknown> & { client: { name: string } | null; owner: { full_name: string } | null; members: { profile: { full_name: string } | null }[] };
    return {
      summary: `Project: ${project.name}`,
      href: `/projects/${project_id}`,
      data: {
        name: project.name, client: p.client?.name ?? null, kind: p.kind, type: p.custom_type || p.type, status: p.status, priority: p.priority,
        start: p.start_date, end: p.end_date, description: p.description, owner: p.owner?.full_name ?? null,
        team: p.members.map((m) => m.profile?.full_name).filter(Boolean),
        budget: has(ctx, "finance.read") ? (project.budget ? `${project.budget} ${p.currency}` : "Not set") : "Not available to this user",
        milestones: plan.milestones.map((m) => ({ title: m.title, due: m.due_date, done: !!m.completed_at })),
        deliverables: plan.deliverables.map((d) => ({ title: d.title, quantity: d.quantity, due: d.due_date, status: d.status })),
        tasks: {
          total: t.length, completed: t.filter((x) => x.status === "completed").length, blocked: t.filter((x) => x.status === "blocked").length,
          overdue: t.filter((x) => x.status !== "completed" && x.due_date && x.due_date < today).length,
        },
        financials: rollup ? (rollup[0] ? { currency: ctx.organization.base_currency, all_time: metricsOut(campaignMetrics(rollup[0])) } : "No financial records yet") : "Not available to this user",
      },
    };
  },
});

const contentPipeline = def({
  name: "content_pipeline",
  description: "Creative studio pipeline: content scheduled in the next N days with status and platform, approvals waiting (pending or changes requested), and upcoming productions (shoots) with stage.",
  permissions: ["creative.read"],
  input: z.object({ days: z.number().int().min(1).max(90), client_id: uuidOrNull }),
  schema: {
    type: "object", additionalProperties: false, required: ["days", "client_id"],
    properties: { days: { type: "integer", description: "How many days ahead (1-90)." }, client_id: nullableId("Client") },
  },
  async run(ctx, { days, client_id }) {
    const supabase = await createClient();
    const today = isoDateInTz(new Date(), ctx.organization.timezone);
    const end = new Date(`${today}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + days);
    let content = supabase.from("content_items").select("title, platform, content_type, publish_date, status, client:clients(name)")
      .eq("organization_id", ctx.organization.id).gte("publish_date", today).lte("publish_date", end.toISOString().slice(0, 10)).order("publish_date").limit(80);
    let approvals = supabase.from("approval_requests").select("title, status, due_date, audience, client:clients(name)")
      .eq("organization_id", ctx.organization.id).in("status", ["pending", "changes_requested"]).order("due_date", { nullsFirst: false }).limit(50);
    let jobs = supabase.from("production_jobs").select("title, kind, stage, starts_at, due_date, location, client:clients(name)")
      .eq("organization_id", ctx.organization.id).not("stage", "in", "(delivered,cancelled)").order("starts_at", { nullsFirst: false }).limit(40);
    if (client_id) { content = content.eq("client_id", client_id); approvals = approvals.eq("client_id", client_id); jobs = jobs.eq("client_id", client_id); }
    const [c, a, j] = await Promise.all([content, approvals, jobs]);
    for (const r of [c, a, j]) if (r.error) throw new Error(`Could not load the studio pipeline: ${r.error.message}`);
    const name = (x: { client: unknown }) => (x.client as { name: string } | null)?.name ?? null;
    return {
      summary: `Content and approvals, next ${days} days`,
      href: "/studio/content",
      data: {
        today,
        content: (c.data ?? []).map((x) => ({ title: x.title, platform: x.platform, type: x.content_type, publish_date: x.publish_date, status: x.status, client: name(x) })),
        approvals_waiting: (a.data ?? []).map((x) => ({ title: x.title, status: x.status, due: x.due_date, audience: x.audience, client: name(x) })),
        productions: (j.data ?? []).map((x) => ({ title: x.title, kind: x.kind, stage: x.stage, starts_at: x.starts_at, due: x.due_date, location: x.location, client: name(x) })),
      },
    };
  },
});

const adIntegrationStatus = def({
  name: "ad_integration_status",
  description: "The real connection state of each advertising platform (Meta, Google Ads, TikTok): whether the server is configured, whether a login is connected, expired or missing, selected ad accounts and when each last synced. The only source for whether an integration is connected.",
  permissions: ["finance.read", "integrations.manage"],
  input: z.object({}),
  schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const [connections, accounts] = await Promise.all([getConnections(ctx), getAdAccounts(ctx)]);
    const setup = getSetupStatus();
    return {
      summary: "Advertising platform connections",
      href: has(ctx, "integrations.manage") ? "/settings/integrations" : "/finance/integrations",
      data: PLATFORMS.map((p) => {
        const c = connections.find((x) => x.platform === p && x.status !== "disconnected");
        const accs = accounts.filter((a) => a.platform === p && a.is_selected);
        return {
          platform: platformName[p],
          server_configured: (setup.platforms.find((x) => x.platform === p)?.missing.length ?? 1) === 0,
          connection: c ? c.status : "not connected",
          connected_since: c?.connected_at ?? null,
          last_error: c?.last_error ?? null,
          selected_accounts: accs.map((a) => ({ name: a.name, client: a.client_name, last_synced: a.last_synced_at, last_sync_status: a.last_sync_status })),
        };
      }),
    };
  },
});

const forecastTool = def({
  name: "forecast",
  description: "Projection of a monthly metric from history (linear trend or average) with a likely range, plus invoices due by month and campaign budget pacing. Results are estimates; say so. Fails with 'not enough history' under 3 months of data.",
  permissions: ["finance.read"],
  input: z.object({
    metric: z.enum(["net_revenue", "ad_spend", "total_costs", "agency_invoiced", "collected"]),
    months_ahead: z.enum(["3", "6", "12"]), client_id: uuidOrNull,
  }),
  schema: {
    type: "object", additionalProperties: false, required: ["metric", "months_ahead", "client_id"],
    properties: {
      metric: { type: "string", enum: ["net_revenue", "ad_spend", "total_costs", "agency_invoiced", "collected"], description: "net_revenue is client sales; agency_invoiced and collected are MUSE's own billing." },
      months_ahead: { type: "string", enum: ["3", "6", "12"] }, client_id: nullableId("Client"),
    },
  },
  async run(ctx, { metric, months_ahead, client_id }) {
    const params = forecastParamsSchema.parse({ horizon: months_ahead, client: client_id ?? undefined });
    const [fc, collections, pacing] = await Promise.all([
      computeForecast(ctx, params), getScheduledCollections(ctx, client_id ?? undefined), getCampaignPacing(ctx, client_id ?? undefined),
    ]);
    const s = fc.series[metric];
    return {
      summary: `Forecast: ${metric.replace(/_/g, " ")}, next ${months_ahead} months`,
      href: `/finance/forecasting?metric=${metric}&horizon=${months_ahead}${client_id ? `&client=${client_id}` : ""}`,
      data: {
        currency: ctx.organization.base_currency, method: params.method, history_months: params.history,
        history: fc.history.map((h) => ({ month: h.period, value: h.values[metric] })),
        forecast: s.enough ? s.points.map((p) => ({ month: p.period, expected: p.expected, low: p.lower, high: p.upper })) : "Not enough history (fewer than 3 months with data)",
        trend_per_month: s.trendPerMonth, history_mean: s.historyMean,
        invoices_due_by_month: collections.map((c) => ({ month: c.label, amount: c.amount.toFixed(2), invoices: c.invoices })),
        campaign_pacing: pacing.slice(0, 25).map((p) => ({
          campaign: p.name, client: p.client, currency: p.currency, budget: p.budget ?? "No budget set", spent: p.spent,
          time_elapsed_pct: p.pacing.elapsedPct, budget_used_pct: p.pacing.spentPct ?? "N/A",
          projected_spend_at_end: p.pacing.projected ?? "N/A", projected_pct_of_budget: p.pacing.projectedPct ?? "N/A",
          finished: p.pacing.finished, not_started: p.pacing.notStarted,
        })),
      },
    };
  },
});

export const AI_TOOLS = [
  agencyOverview, listClientsTool, listProjectsTool, projectDetails, listTasksTool, teamWorkload,
  campaignPerformance, financeSummary, financialAlerts, invoicesSummary, forecastTool, adIntegrationStatus, contentPipeline,
] as const;

export type AiToolName = (typeof AI_TOOLS)[number]["name"];

export function toolsFor(ctx: SessionContext) {
  return AI_TOOLS.filter((t) => t.permissions.some((p) => ctx.permissions.has(p)));
}

/**
 * API tool definitions for this user, in a fixed order (keeps the prompt cache stable).
 * Inputs stream as generated (eager_input_streaming), so the API does not validate
 * them: runTool() validates every input with its Zod schema before running anything.
 */
export function apiToolsFor(ctx: SessionContext): Anthropic.Beta.BetaTool[] {
  return toolsFor(ctx).map((t) => ({
    name: t.name, description: t.description, eager_input_streaming: true,
    input_schema: t.schema as Anthropic.Beta.BetaTool["input_schema"],
  }));
}

export type ToolRun = { tool: string; input: unknown; ok: boolean; summary: string; href?: string; result: string };

/** Validates and runs one tool call for the user. Never throws: errors become an error result for the model. */
export async function runTool(ctx: SessionContext, name: string, input: unknown): Promise<ToolRun> {
  const tool = AI_TOOLS.find((t) => t.name === name);
  if (!tool) return { tool: name, input, ok: false, summary: `Unknown tool ${name}`, result: JSON.stringify({ error: "Unknown tool" }) };
  if (!tool.permissions.some((p) => ctx.permissions.has(p))) {
    return { tool: name, input, ok: false, summary: `Not permitted: ${name}`, result: JSON.stringify({ error: "This user is not allowed to see this data." }) };
  }
  const parsed = (tool.input as z.ZodTypeAny).safeParse(input);
  if (!parsed.success) {
    return { tool: name, input, ok: false, summary: `Invalid request to ${name}`, result: JSON.stringify({ error: "Invalid input", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }) };
  }
  try {
    const out = await (tool.run as (c: SessionContext, i: unknown) => Promise<ToolResult>)(ctx, parsed.data);
    return { tool: name, input: parsed.data, ok: true, summary: out.summary, href: out.href, result: JSON.stringify(out.data) };
  } catch (e) {
    console.error(`[ai] tool ${name} failed`, e);
    return { tool: name, input: parsed.data, ok: false, summary: `Could not read data (${name})`, result: JSON.stringify({ error: "The data could not be loaded. Do not guess the figures; tell the user it failed." }) };
  }
}
