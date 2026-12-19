import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAuthState, type SessionContext } from "@/lib/auth/context";
import type { InvoiceDetail } from "@/features/invoices/queries";

export type PortalSummary = {
  client: { id: string; name: string; logo_url: string | null };
  projects: {
    id: string; name: string; kind: string; type: string; status: string; start_date: string | null; end_date: string | null;
    deliverables_total: number; deliverables_done: number;
  }[];
  deliverables: {
    id: string; title: string; project_id: string; project_name: string; status: string; quantity: number;
    due_date: string | null; delivered_at: string | null;
  }[];
  pending_approvals: number;
};

/** For portal pages: the signed-in client member and their client's summary. Staff go to the app. */
export const requirePortal = cache(async (): Promise<{ ctx: SessionContext; summary: PortalSummary }> => {
  const state = await getAuthState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "no_organization") redirect("/onboarding");
  const ctx = state.context;
  if (ctx.role !== "client") redirect("/dashboard");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("portal_summary", { p_org: ctx.organization.id });
  if (error || !data) throw new Error(`Could not load the portal: ${error?.message ?? "no data"}`);
  return { ctx, summary: data as PortalSummary };
});

export type PortalInvoice = {
  id: string; invoice_number: string; status: string; issue_date: string; due_date: string; currency: string;
  total: string; amount_paid: string; balance_due: string;
};

export async function portalInvoices(ctx: SessionContext) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("portal_invoices", { p_org: ctx.organization.id });
  if (error) throw new Error(`Could not load invoices: ${error.message}`);
  return (data ?? []) as PortalInvoice[];
}

export async function portalInvoice(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("portal_invoice", { p_org: ctx.organization.id, p_invoice: id });
  if (error) throw new Error(`Could not load the invoice: ${error.message}`);
  if (!data) return null;
  return data as {
    invoice: InvoiceDetail;
    org: { name: string; tagline: string | null };
    profile: { billing_email: string | null; billing_address: string | null; tax_registration_number: string | null } | null;
  };
}

export type PortalContent = {
  id: string; title: string; platform: string; content_type: string; publish_date: string; publish_time: string | null;
  caption: string | null; status: string; published_url: string | null; project_name: string | null;
};

export async function portalContent(ctx: SessionContext, from: string, to: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("portal_content", { p_org: ctx.organization.id, p_from: from, p_to: to });
  if (error) throw new Error(`Could not load the content schedule: ${error.message}`);
  return (data ?? []) as PortalContent[];
}

export type PortalApproval = {
  id: string; title: string; status: string; current_round: number; due_date: string | null; updated_at: string;
  project_id: string;
};

export async function portalApprovals(ctx: SessionContext, status: "open" | "done" | "all") {
  const supabase = await createClient();
  let q = supabase.from("approval_requests").select("id, title, status, current_round, due_date, updated_at, project_id")
    .eq("organization_id", ctx.organization.id).eq("audience", "client").neq("status", "withdrawn");
  if (status === "open") q = q.in("status", ["pending", "changes_requested"]);
  if (status === "done") q = q.in("status", ["approved", "rejected"]);
  const { data, error } = await q.order("status").order("due_date", { nullsFirst: false }).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(`Could not load approvals: ${error.message}`);
  return (data ?? []) as unknown as PortalApproval[];
}
