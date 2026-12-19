import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { ilikeTerm, one, pageParam, pick, rangeFor, sortParam, uuidParam, PAGE_SIZE, type SearchParams } from "@/lib/list-params";
import { CLIENT_STATUSES } from "./schema";

export const CLIENT_SORTS = ["name", "status", "created_at", "start_date", "contract_end_date"] as const;

export type ClientListRow = {
  id: string;
  name: string;
  logo_url: string | null;
  industry: string | null;
  status: string;
  primary_contact_name: string | null;
  email: string | null;
  start_date: string | null;
  contract_end_date: string | null;
  account_manager: { full_name: string; email: string } | null;
  projects: { count: number }[];
};

export function parseClientListParams(params: SearchParams) {
  return {
    q: one(params, "q"),
    status: pick(params, "status", CLIENT_STATUSES),
    manager: uuidParam(params, "manager"),
    archived: one(params, "archived") === "1",
    page: pageParam(params),
    ...sortParam(params, CLIENT_SORTS, { sort: "name", dir: "asc" }),
  };
}

export async function listClients(ctx: SessionContext, p: ReturnType<typeof parseClientListParams>) {
  const supabase = await createClient();
  let query = supabase
    .from("clients")
    .select(
      "id, name, logo_url, industry, status, primary_contact_name, email, start_date, contract_end_date, account_manager:profiles!clients_account_manager_id_fkey(full_name, email), projects(count)",
      { count: "exact" },
    )
    .eq("organization_id", ctx.organization.id);
  if (p.q) {
    const t = ilikeTerm(p.q);
    query = query.or(`name.ilike.${t},industry.ilike.${t},primary_contact_name.ilike.${t},email.ilike.${t}`);
  }
  if (p.status) query = query.eq("status", p.status);
  else if (!p.archived) query = query.neq("status", "archived");
  if (p.manager) query = query.eq("account_manager_id", p.manager);
  const [from, to] = rangeFor(p.page);
  const { data, count, error } = await query
    .order(p.sort, { ascending: p.dir === "asc", nullsFirst: false })
    .order("name")
    .range(from, to);
  if (error) throw new Error(`Could not load clients: ${error.message}`);
  return { rows: (data ?? []) as unknown as ClientListRow[], total: count ?? 0, pageSize: PAGE_SIZE };
}

export type ClientRecord = {
  id: string;
  name: string;
  logo_url: string | null;
  industry: string | null;
  primary_contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  website: string | null;
  social_accounts: Record<string, string>;
  account_manager_id: string | null;
  services: string[];
  contract_type: string | null;
  contract_value: string | null;
  contract_currency: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  start_date: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  account_manager: { full_name: string; email: string; avatar_url: string | null } | null;
};

export async function getClientRecord(ctx: SessionContext, id: string): Promise<ClientRecord | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("clients")
    .select("*, account_manager:profiles!clients_account_manager_id_fkey(full_name, email, avatar_url)")
    .eq("id", id)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load client: ${error.message}`);
  if (!data) return null;
  return { ...data, contract_value: data.contract_value === null ? null : String(data.contract_value) } as ClientRecord;
}

export type ClientProjectRow = {
  id: string;
  name: string;
  kind: "project" | "campaign";
  type: string;
  custom_type: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  end_date: string | null;
  budget: string | null;
  currency: string;
  tasks: { count: number }[];
};

export async function getClientProjects(ctx: SessionContext, clientId: string): Promise<ClientProjectRow[]> {
  if (!ctx.permissions.has("projects.read")) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, kind, type, custom_type, status, priority, start_date, end_date, budget, currency, tasks(count)")
    .eq("organization_id", ctx.organization.id)
    .eq("client_id", clientId)
    .order("start_date", { ascending: false, nullsFirst: false });
  if (error) throw new Error(`Could not load projects: ${error.message}`);
  return (data ?? []).map((p) => ({ ...p, budget: p.budget === null ? null : String(p.budget) })) as ClientProjectRow[];
}

export type FinancialSummary = {
  base_currency: string;
  invoiced_base: string;
  collected_base: string;
  outstanding_base: string;
  overdue_base: string;
  invoice_count: number;
  draft_count: number;
  last_payment_at: string | null;
  budgets: { currency: string; total: string }[];
};

export async function getClientFinancials(ctx: SessionContext, clientId: string) {
  if (!ctx.permissions.has("invoices.read")) return null;
  const supabase = await createClient();
  const [{ data: summary, error }, { data: invoices }] = await Promise.all([
    supabase.rpc("client_financial_summary", { p_client: clientId }),
    supabase
      .from("invoices")
      .select("id, invoice_number, status, issue_date, due_date, currency, total, balance_due, project:projects(name)")
      .eq("organization_id", ctx.organization.id)
      .eq("client_id", clientId)
      .order("issue_date", { ascending: false })
      .limit(50),
  ]);
  if (error) throw new Error(`Could not load financials: ${error.message}`);
  return {
    summary: summary as FinancialSummary,
    invoices: (invoices ?? []).map((i) => ({ ...i, total: String(i.total), balance_due: String(i.balance_due) })) as unknown as {
      id: string; invoice_number: string; status: string; issue_date: string; due_date: string; currency: string;
      total: string; balance_due: string; project: { name: string } | null;
    }[],
  };
}

export type ActivityRow = {
  id: number;
  verb: string;
  entity_type: string;
  entity_label: string | null;
  metadata: { from?: string; to?: string };
  created_at: string;
  actor: { full_name: string; email: string; avatar_url: string | null } | null;
};

export async function getActivity(ctx: SessionContext, filter: { clientId?: string; projectId?: string }, limit = 50): Promise<ActivityRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from("activities")
    .select("id, verb, entity_type, entity_label, metadata, created_at, actor:profiles(full_name, email, avatar_url)")
    .eq("organization_id", ctx.organization.id);
  if (filter.clientId) query = query.eq("client_id", filter.clientId);
  if (filter.projectId) query = query.eq("project_id", filter.projectId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(`Could not load activity: ${error.message}`);
  return (data ?? []) as unknown as ActivityRow[];
}

export async function getAttachments(ctx: SessionContext, filter: { clientId?: string; projectId?: string; taskId?: string }) {
  const supabase = await createClient();
  let query = supabase
    .from("attachments")
    .select("id, file_name, mime_type, size_bytes, created_at, uploader:profiles(full_name, email)")
    .eq("organization_id", ctx.organization.id);
  if (filter.clientId) query = query.eq("client_id", filter.clientId);
  if (filter.projectId) query = query.eq("project_id", filter.projectId);
  if (filter.taskId) query = query.eq("task_id", filter.taskId);
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error(`Could not load files: ${error.message}`);
  return ((data ?? []) as unknown as { id: string; file_name: string; mime_type: string | null; size_bytes: number; created_at: string; uploader: { full_name: string; email: string } | null }[])
    .map((f) => ({ ...f, uploader: f.uploader?.full_name || f.uploader?.email || null }));
}
