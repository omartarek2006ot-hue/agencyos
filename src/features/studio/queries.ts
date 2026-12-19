import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/lib/auth/context";
import { isoDateInTz } from "@/lib/tz";
import { ilikeTerm, one, pageParam, pick, rangeFor, uuidParam, type SearchParams } from "@/lib/list-params";
import {
  APPROVAL_AUDIENCES, APPROVAL_STATUSES, CONTENT_PLATFORMS, CONTENT_STATUSES, MEDIA_KINDS, PRODUCTION_KINDS, PRODUCTION_STAGES,
} from "./schema";
import { MEDIA_BUCKET } from "./constants";

export type StudioOptions = {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; client_id: string }[];
  members: { id: string; name: string }[];
  deliverables: { id: string; title: string; project_id: string }[];
};

/** Pick-lists for studio forms: open clients/projects, active staff, their deliverables. */
export async function getStudioOptions(ctx: SessionContext): Promise<StudioOptions> {
  const supabase = await createClient();
  const org = ctx.organization.id;
  const [clients, projects, members] = await Promise.all([
    supabase.from("clients").select("id, name").eq("organization_id", org).neq("status", "archived").order("name").limit(500),
    supabase.from("projects").select("id, name, client_id").eq("organization_id", org)
      .in("status", ["planning", "active", "on_hold"]).order("name").limit(500),
    supabase.from("organization_members").select("user_id, profile:profiles(full_name, email)")
      .eq("organization_id", org).eq("status", "active").neq("role", "client"),
  ]);
  const projectIds = (projects.data ?? []).map((p) => p.id);
  const deliverables = projectIds.length
    ? await supabase.from("project_deliverables").select("id, title, project_id").in("project_id", projectIds).order("title").limit(1000)
    : { data: [] };
  return {
    clients: clients.data ?? [],
    projects: projects.data ?? [],
    members: ((members.data ?? []) as unknown as { user_id: string; profile: { full_name: string; email: string } | null }[])
      .map((m) => ({ id: m.user_id, name: m.profile?.full_name || m.profile?.email || "Unknown" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    deliverables: deliverables.data ?? [],
  };
}

const monthParam = (params: SearchParams) => {
  const m = one(params, "month");
  return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : undefined;
};

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------
export function parseContentParams(params: SearchParams) {
  const assignee = one(params, "assignee");
  return {
    view: pick(params, "view", ["calendar", "list"] as const) ?? "calendar",
    month: monthParam(params),
    q: one(params, "q"),
    client: uuidParam(params, "client"),
    platform: pick(params, "platform", CONTENT_PLATFORMS),
    status: pick(params, "status", CONTENT_STATUSES),
    assignee: assignee === "me" ? ("me" as const) : uuidParam(params, "assignee"),
  };
}
export type ContentParams = ReturnType<typeof parseContentParams>;

export type ContentRow = {
  id: string;
  title: string;
  client_id: string;
  project_id: string | null;
  platform: string;
  content_type: string;
  publish_date: string;
  publish_time: string | null;
  caption: string | null;
  assignee_id: string | null;
  status: string;
  published_url: string | null;
  notes: string | null;
  published_at: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  assignee: { id: string; full_name: string } | null;
};

const CONTENT_SELECT = `id, title, client_id, project_id, platform, content_type, publish_date, publish_time, caption, assignee_id,
  status, published_url, notes, published_at, client:clients(id, name), project:projects(id, name),
  assignee:profiles!content_items_assignee_id_fkey(id, full_name)`;

export async function listContent(ctx: SessionContext, p: ContentParams, from: string, to: string) {
  const supabase = await createClient();
  let q = supabase.from("content_items").select(CONTENT_SELECT).eq("organization_id", ctx.organization.id)
    .gte("publish_date", from).lte("publish_date", to);
  if (p.q) q = q.or(`title.ilike.${ilikeTerm(p.q)},caption.ilike.${ilikeTerm(p.q)}`);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.platform) q = q.eq("platform", p.platform);
  if (p.status) q = q.eq("status", p.status);
  if (p.assignee === "me") q = q.eq("assignee_id", ctx.user.id);
  else if (p.assignee) q = q.eq("assignee_id", p.assignee);
  const { data, error } = await q.order("publish_date").order("publish_time", { nullsFirst: true }).order("title").limit(1000);
  if (error) throw new Error(`Could not load content: ${error.message}`);
  return (data ?? []) as unknown as ContentRow[];
}

/** Content items a request can be linked to (not yet published or cancelled). */
export async function contentForApproval(ctx: SessionContext) {
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select("id, title, client_id, publish_date")
    .eq("organization_id", ctx.organization.id).in("status", ["idea", "drafting", "in_review", "changes_requested"])
    .order("publish_date").limit(500);
  return data ?? [];
}

// ---------------------------------------------------------------------------
// Production
// ---------------------------------------------------------------------------
export function parseProductionParams(params: SearchParams) {
  return {
    show: pick(params, "show", ["upcoming", "all", "delivered"] as const) ?? "upcoming",
    q: one(params, "q"),
    stage: pick(params, "stage", PRODUCTION_STAGES),
    kind: pick(params, "kind", PRODUCTION_KINDS),
    client: uuidParam(params, "client"),
    lead: one(params, "lead") === "me" ? ("me" as const) : uuidParam(params, "lead"),
    page: pageParam(params),
  };
}
export type ProductionParams = ReturnType<typeof parseProductionParams>;

export type ProductionRow = {
  id: string;
  title: string;
  kind: string;
  stage: string;
  location: string | null;
  starts_at: string | null;
  ends_at: string | null;
  all_day: boolean;
  due_date: string | null;
  delivered_at: string | null;
  notes: string | null;
  project_id: string;
  client_id: string;
  deliverable_id: string | null;
  lead_id: string | null;
  project: { id: string; name: string } | null;
  client: { id: string; name: string } | null;
  deliverable: { id: string; title: string; status: string } | null;
  lead: { id: string; full_name: string } | null;
  crew: { user_id: string; role_label: string | null; profile: { full_name: string } | null }[];
};

const PRODUCTION_SELECT = `id, title, kind, stage, location, starts_at, ends_at, all_day, due_date, delivered_at, notes,
  project_id, client_id, deliverable_id, lead_id,
  project:projects(id, name), client:clients(id, name), deliverable:project_deliverables(id, title, status),
  lead:profiles!production_jobs_lead_id_fkey(id, full_name),
  crew:production_assignments(user_id, role_label, profile:profiles(full_name))`;

export const PRODUCTION_PAGE = 25;

export async function listProduction(ctx: SessionContext, p: ProductionParams) {
  const supabase = await createClient();
  const today = isoDateInTz(new Date(), ctx.organization.timezone);
  let q = supabase.from("production_jobs").select(PRODUCTION_SELECT, { count: "exact" }).eq("organization_id", ctx.organization.id);
  if (p.show === "upcoming") q = q.not("stage", "in", "(delivered,cancelled)");
  if (p.show === "delivered") q = q.eq("stage", "delivered");
  if (p.q) q = q.or(`title.ilike.${ilikeTerm(p.q)},location.ilike.${ilikeTerm(p.q)}`);
  if (p.stage) q = q.eq("stage", p.stage);
  if (p.kind) q = q.eq("kind", p.kind);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.lead === "me") q = q.eq("lead_id", ctx.user.id);
  else if (p.lead) q = q.eq("lead_id", p.lead);
  const [from, to] = rangeFor(p.page, PRODUCTION_PAGE);
  const ordered = p.show === "delivered"
    ? q.order("delivered_at", { ascending: false })
    : q.order("starts_at", { ascending: true, nullsFirst: false }).order("due_date", { ascending: true, nullsFirst: false });
  const { data, count, error } = await ordered.order("created_at", { ascending: false }).range(from, to);
  if (error) throw new Error(`Could not load productions: ${error.message}`);
  return { rows: (data ?? []) as unknown as ProductionRow[], total: count ?? 0, today };
}

export async function getProduction(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("production_jobs")
    .select(`${PRODUCTION_SELECT}, created_at, updated_at, creator:profiles!production_jobs_created_by_fkey(full_name)`)
    .eq("id", id).eq("organization_id", ctx.organization.id).maybeSingle();
  if (error) throw new Error(`Could not load production: ${error.message}`);
  return data as unknown as (ProductionRow & { created_at: string; updated_at: string; creator: { full_name: string } | null }) | null;
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------
export const MEDIA_PAGE = 24;

export function parseMediaParams(params: SearchParams) {
  const tag = one(params, "tag")?.trim().toLowerCase();
  return {
    q: one(params, "q"),
    client: uuidParam(params, "client"),
    project: uuidParam(params, "project"),
    kind: pick(params, "kind", MEDIA_KINDS),
    tag: tag && tag.length <= 40 ? tag : undefined,
    asset: uuidParam(params, "asset"),
    page: pageParam(params),
  };
}
export type MediaParams = ReturnType<typeof parseMediaParams>;

export type MediaRow = {
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  kind: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  created_at: string;
  client_id: string;
  project_id: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  uploader: { full_name: string } | null;
  in_review: { round_id: string }[];
};

const MEDIA_SELECT = `id, title, description, tags, kind, file_name, mime_type, size_bytes, width, height, duration_seconds, created_at,
  client_id, project_id, client:clients(id, name), project:projects(id, name),
  uploader:profiles!media_assets_uploaded_by_fkey(full_name), in_review:approval_round_assets(round_id)`;

export async function listMedia(ctx: SessionContext, p: MediaParams) {
  const supabase = await createClient();
  let q = supabase.from("media_assets").select(MEDIA_SELECT, { count: "exact" }).eq("organization_id", ctx.organization.id);
  if (p.q) q = q.or(`title.ilike.${ilikeTerm(p.q)},file_name.ilike.${ilikeTerm(p.q)},description.ilike.${ilikeTerm(p.q)}`);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.project) q = q.eq("project_id", p.project);
  if (p.kind) q = q.eq("kind", p.kind);
  if (p.tag) q = q.contains("tags", [p.tag]);
  const [from, to] = rangeFor(p.page, MEDIA_PAGE);
  const { data, count, error } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) throw new Error(`Could not load media: ${error.message}`);
  return { rows: (data ?? []) as unknown as MediaRow[], total: count ?? 0 };
}

export async function getMedia(ctx: SessionContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("media_assets").select(MEDIA_SELECT).eq("id", id).eq("organization_id", ctx.organization.id).maybeSingle();
  return data as unknown as MediaRow | null;
}

/** Files of one client, for attaching to an approval round. */
export async function mediaForClient(ctx: SessionContext, clientId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("media_assets").select("id, title, kind, file_name, mime_type, project_id, created_at")
    .eq("organization_id", ctx.organization.id).eq("client_id", clientId).order("created_at", { ascending: false }).limit(300);
  return data ?? [];
}

/** Signed thumbnail/preview URLs for images (issued as the user). */
export async function signedUrls(paths: { id: string; storage_path: string }[], seconds = 60 * 30) {
  if (paths.length === 0) return {} as Record<string, string>;
  const supabase = await createClient();
  const { data } = await supabase.storage.from(MEDIA_BUCKET).createSignedUrls(paths.map((p) => p.storage_path), seconds);
  const byPath = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
  const out: Record<string, string> = {};
  for (const p of paths) {
    const url = byPath.get(p.storage_path);
    if (url) out[p.id] = url;
  }
  return out;
}

export async function storagePaths(ctx: SessionContext | null, ids: string[]) {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  let q = supabase.from("media_assets").select("id, storage_path, kind").in("id", ids);
  if (ctx) q = q.eq("organization_id", ctx.organization.id);
  const { data } = await q;
  return data ?? [];
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------
export function parseApprovalParams(params: SearchParams) {
  return {
    status: (pick(params, "status", [...APPROVAL_STATUSES, "open", "all"] as const) ?? "open"),
    audience: pick(params, "audience", APPROVAL_AUDIENCES),
    client: uuidParam(params, "client"),
    q: one(params, "q"),
    page: pageParam(params),
  };
}
export type ApprovalParams = ReturnType<typeof parseApprovalParams>;

export type ApprovalRow = {
  id: string;
  title: string;
  description: string | null;
  audience: string;
  status: string;
  current_round: number;
  due_date: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  client_id: string;
  project_id: string;
  deliverable_id: string | null;
  content_item_id: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  deliverable: { id: string; title: string; status: string } | null;
  content: { id: string; title: string; platform: string; publish_date: string; status: string; caption: string | null } | null;
  submitter: { full_name: string } | null;
};

const APPROVAL_SELECT = `id, title, description, audience, status, current_round, due_date, decided_at, created_at, updated_at,
  client_id, project_id, deliverable_id, content_item_id,
  client:clients(id, name), project:projects(id, name), deliverable:project_deliverables(id, title, status),
  content:content_items(id, title, platform, publish_date, status, caption),
  submitter:profiles!approval_requests_submitted_by_fkey(full_name)`;

export const APPROVAL_PAGE = 25;

export async function listApprovals(ctx: SessionContext, p: ApprovalParams) {
  const supabase = await createClient();
  let q = supabase.from("approval_requests").select(APPROVAL_SELECT, { count: "exact" }).eq("organization_id", ctx.organization.id);
  if (p.status === "open") q = q.in("status", ["pending", "changes_requested"]);
  else if (p.status !== "all") q = q.eq("status", p.status);
  if (p.audience) q = q.eq("audience", p.audience);
  if (p.client) q = q.eq("client_id", p.client);
  if (p.q) q = q.ilike("title", ilikeTerm(p.q));
  const [from, to] = rangeFor(p.page, APPROVAL_PAGE);
  const { data, count, error } = await q.order("status").order("due_date", { nullsFirst: false }).order("updated_at", { ascending: false }).range(from, to);
  if (error) throw new Error(`Could not load approvals: ${error.message}`);
  return { rows: (data ?? []) as unknown as ApprovalRow[], total: count ?? 0 };
}

export type ApprovalRound = {
  id: string;
  round: number;
  note: string | null;
  submitted_at: string;
  submitted_by: string | null;
  submitter: { full_name: string } | null;
  assets: { asset: { id: string; title: string; kind: string; file_name: string; mime_type: string; size_bytes: number; storage_path: string; width: number | null; height: number | null } | null }[];
};

export type ApprovalDecision = {
  id: string;
  round: number;
  kind: string;
  comment: string | null;
  internal_only: boolean;
  by_client: boolean;
  recorded_for_client: boolean;
  decided_at: string;
  decided_by: string | null;
  decider: { full_name: string } | null;
};

/** One request with its rounds, files and history. RLS scopes it for staff and portal clients alike. */
export async function getApproval(id: string, orgId: string, { withNames = true } = {}) {
  const supabase = await createClient();
  const { data: request, error } = await supabase.from("approval_requests").select(APPROVAL_SELECT)
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (error) throw new Error(`Could not load approval: ${error.message}`);
  if (!request) return null;
  const [rounds, decisions] = await Promise.all([
    supabase.from("approval_rounds")
      .select(`id, round, note, submitted_at, submitted_by, ${withNames ? "submitter:profiles!approval_rounds_submitted_by_fkey(full_name)," : ""}
        assets:approval_round_assets(asset:media_assets(id, title, kind, file_name, mime_type, size_bytes, storage_path, width, height))`)
      .eq("request_id", id).order("round", { ascending: false }),
    supabase.from("approval_decisions")
      .select(`id, round, kind, comment, internal_only, by_client, recorded_for_client, decided_at, decided_by
        ${withNames ? ", decider:profiles!approval_decisions_decided_by_fkey(full_name)" : ""}`)
      .eq("request_id", id).order("decided_at", { ascending: true }),
  ]);
  if (rounds.error) throw new Error(`Could not load approval rounds: ${rounds.error.message}`);
  if (decisions.error) throw new Error(`Could not load approval history: ${decisions.error.message}`);
  return {
    request: request as unknown as ApprovalRow,
    rounds: (rounds.data ?? []) as unknown as ApprovalRound[],
    decisions: (decisions.data ?? []) as unknown as ApprovalDecision[],
  };
}

export async function approvalCounts(ctx: SessionContext) {
  const supabase = await createClient();
  const [pending, changes] = await Promise.all([
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("organization_id", ctx.organization.id).eq("status", "pending"),
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("organization_id", ctx.organization.id).eq("status", "changes_requested"),
  ]);
  return { pending: pending.count ?? 0, changes: changes.count ?? 0 };
}
