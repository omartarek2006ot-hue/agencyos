import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import type { DateRange } from "@/lib/date-range";

export type DashboardSummary = {
  today: string;
  base_currency: string;
  clients: { active: number; total: number; new_in_range: number };
  projects: { active: number; planning: number; completed_in_range: number; completed_total: number };
  tasks: { pending: number; overdue: number; blocked: number; completed_in_range: number };
  billing: {
    collected_in_range: string;
    invoiced_in_range: string;
    outstanding: string;
    overdue: string;
    outstanding_count: number;
    monthly: { month: string; collected: string }[];
  };
  deadlines: {
    kind: "task" | "project"; id: string; title: string; date: string; status: string;
    priority: string; client: string | null; assignee: string | null;
  }[];
  workload: {
    user_id: string; name: string; avatar_url: string | null; job_title: string | null; available: boolean;
    capacity_hours: string; open: number; in_progress: number; overdue: number; estimated_hours: string;
  }[];
  meetings: { id: string; title: string; type: string; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null; client: string | null }[];
  timezone: string;
};

export type ActivityItem = {
  id: number;
  verb: string;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  metadata: { from?: string; to?: string };
  created_at: string;
  actor: { full_name: string; avatar_url: string | null } | null;
};

export async function getDashboard(ctx: SessionContext, range: DateRange) {
  const supabase = await createClient();
  const orgId = ctx.organization.id;
  if (ctx.permissions.has("invoices.read")) {
    await supabase.rpc("refresh_overdue_invoices", { org: orgId });
  }
  const [summary, activity] = await Promise.all([
    supabase.rpc("dashboard_summary", { p_org: orgId, p_from: range.from, p_to: range.to }),
    supabase
      .from("activities")
      .select("id, verb, entity_type, entity_id, entity_label, metadata, created_at, actor:profiles(full_name, avatar_url)")
      .eq("organization_id", orgId)
      .not("entity_type", "in", "(member,organization)")
      .order("created_at", { ascending: false })
      .limit(12),
  ]);
  if (summary.error) throw new Error(`Dashboard summary failed: ${summary.error.message}`);
  if (activity.error) throw new Error(`Activity feed failed: ${activity.error.message}`);
  return { summary: summary.data as DashboardSummary, activity: (activity.data ?? []) as unknown as ActivityItem[] };
}

export type QuickCreateOptions = {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; client_id: string }[];
  members: { id: string; name: string }[];
  currencies: string[];
  baseCurrency: string;
};

export async function getQuickCreateOptions(ctx: SessionContext): Promise<QuickCreateOptions> {
  const supabase = await createClient();
  const orgId = ctx.organization.id;
  const [clients, projects, members, currencies] = await Promise.all([
    ctx.permissions.has("clients.read")
      ? supabase.from("clients").select("id, name").eq("organization_id", orgId).neq("status", "archived").order("name").limit(500)
      : Promise.resolve({ data: [] }),
    ctx.permissions.has("projects.read")
      ? supabase.from("projects").select("id, name, client_id").eq("organization_id", orgId)
          .in("status", ["planning", "active", "on_hold"]).order("name").limit(500)
      : Promise.resolve({ data: [] }),
    supabase.from("organization_members").select("user_id, profile:profiles(full_name, email)")
      .eq("organization_id", orgId).eq("status", "active").neq("role", "client"),
    supabase.from("currencies").select("code").eq("is_active", true).order("code"),
  ]);
  return {
    clients: clients.data ?? [],
    projects: projects.data ?? [],
    members: ((members.data ?? []) as unknown as { user_id: string; profile: { full_name: string; email: string } | null }[])
      .map((m) => ({ id: m.user_id, name: m.profile?.full_name || m.profile?.email || "Unknown" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    currencies: (currencies.data ?? []).map((c) => c.code),
    baseCurrency: ctx.organization.base_currency,
  };
}
