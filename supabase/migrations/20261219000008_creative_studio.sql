-- =============================================================================
-- AgencyOS — Phase 4: Creative Studio and client portal
--   * Content planner (content_items)
--   * Production manager (production_jobs, production_assignments)
--   * Media library (media_assets + private "media" bucket)
--   * Approvals (approval_requests, approval_rounds, approval_round_assets,
--     approval_decisions). Writes go only through SECURITY DEFINER functions
--     that check permissions explicitly; history rows are immutable.
--   * Client portal: client members see only their own client's client-facing
--     approvals, the assets in them, approved content and safe project data.
-- =============================================================================

create type public.content_platform as enum ('instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'snapchat', 'website', 'other');
create type public.content_type as enum ('post', 'reel', 'story', 'carousel', 'video', 'short', 'article', 'ad', 'other');
create type public.content_status as enum ('idea', 'drafting', 'in_review', 'changes_requested', 'approved', 'scheduled', 'published', 'cancelled');
create type public.production_kind as enum ('photography', 'videography', 'editing', 'design', 'other');
create type public.production_stage as enum ('planning', 'pre_production', 'shooting', 'editing', 'review', 'delivered', 'cancelled');
create type public.media_kind as enum ('image', 'video', 'audio', 'document');
create type public.approval_status as enum ('pending', 'changes_requested', 'approved', 'rejected', 'withdrawn');
create type public.approval_audience as enum ('internal', 'client');
create type public.approval_decision_kind as enum ('comment', 'approved', 'changes_requested', 'rejected');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The client a portal user represents in an organization (null for staff).
create or replace function public.portal_client_id(org uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select m.client_id from public.organization_members m
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active' and m.role = 'client'
$$;

-- An active, non-client member of the organization (assignees, leads, crew).
create or replace function public.is_staff_member(org uuid, person uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org and m.user_id = person and m.status = 'active' and m.role <> 'client'
  )
$$;

-- client must belong to org; project (optional) must belong to that client.
create or replace function public.studio_check_links(p_org uuid, p_client uuid, p_project uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.clients where id = p_client and organization_id = p_org) then
    raise exception 'Client does not belong to this organization' using errcode = '23503';
  end if;
  if p_project is not null and not exists (
    select 1 from public.projects where id = p_project and organization_id = p_org and client_id = p_client
  ) then
    raise exception 'The project must belong to the same client' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Content planner
-- ---------------------------------------------------------------------------
create table public.content_items (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  project_id       uuid references public.projects(id) on delete set null,
  title            text not null check (length(trim(title)) between 1 and 160),
  platform         public.content_platform not null,
  content_type     public.content_type not null,
  publish_date     date not null,
  publish_time     time,
  caption          text check (caption is null or length(caption) <= 5000),
  assignee_id      uuid references public.profiles(id) on delete set null,
  status           public.content_status not null default 'idea',
  published_url    text check (published_url is null or (length(published_url) <= 500 and published_url ~* '^https?://')),
  notes            text check (notes is null or length(notes) <= 2000),
  published_at     timestamptz,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index content_items_org_date_idx on public.content_items(organization_id, publish_date);
create index content_items_client_idx on public.content_items(client_id);
create index content_items_assignee_idx on public.content_items(assignee_id);

create or replace function public.content_items_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.studio_check_links(new.organization_id, new.client_id, new.project_id);
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and not public.is_staff_member(new.organization_id, new.assignee_id) then
    raise exception 'The creator must be an active team member' using errcode = '22023';
  end if;
  -- "Approved" means a reviewer approved it: set by the approvals workflow, or
  -- by someone who may review approvals.
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved')
     and coalesce(current_setting('aos.approval_sync', true), 'off') <> 'on'
     and auth.uid() is not null
     and not public.has_permission(new.organization_id, 'approvals.review') then
    raise exception 'Only an approver can mark content as approved — submit it for approval instead' using errcode = '42501';
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    new.published_at := now();
  elsif new.status <> 'published' then
    new.published_at := null;
  end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;
create trigger content_items_before_write before insert or update on public.content_items
  for each row execute function public.content_items_before_write();
create trigger content_items_org_lock before update on public.content_items
  for each row execute function public.prevent_org_change();
create trigger content_items_audit after insert or update or delete on public.content_items
  for each row execute function public.audit_row_change('content', 'title');

-- ---------------------------------------------------------------------------
-- Production manager
-- ---------------------------------------------------------------------------
create table public.production_jobs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  deliverable_id   uuid references public.project_deliverables(id) on delete set null,
  title            text not null check (length(trim(title)) between 1 and 160),
  kind             public.production_kind not null,
  stage            public.production_stage not null default 'planning',
  location         text check (location is null or length(location) <= 200),
  starts_at        timestamptz,
  ends_at          timestamptz,
  all_day          boolean not null default false,
  due_date         date,
  lead_id          uuid references public.profiles(id) on delete set null,
  notes            text check (notes is null or length(notes) <= 2000),
  delivered_at     timestamptz,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at >= starts_at),
  check (ends_at is null or starts_at is not null),
  check (not all_day or (starts_at is not null and ends_at is null))
);
create index production_jobs_org_start_idx on public.production_jobs(organization_id, starts_at);
create index production_jobs_project_idx on public.production_jobs(project_id);

create table public.production_assignments (
  job_id           uuid not null references public.production_jobs(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  role_label       text check (role_label is null or length(role_label) <= 60),
  created_at       timestamptz not null default now(),
  primary key (job_id, user_id)
);
create index production_assignments_user_idx on public.production_assignments(user_id);

create or replace function public.production_jobs_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_client uuid;
begin
  select client_id into v_client from public.projects where id = new.project_id and organization_id = new.organization_id;
  if v_client is null then
    raise exception 'Project does not belong to this organization' using errcode = '23503';
  end if;
  new.client_id := v_client;
  if new.deliverable_id is not null and not exists (
    select 1 from public.project_deliverables where id = new.deliverable_id and project_id = new.project_id
  ) then
    raise exception 'The deliverable must belong to the same project' using errcode = '22023';
  end if;
  if new.lead_id is not null and (tg_op = 'INSERT' or new.lead_id is distinct from old.lead_id)
     and not public.is_staff_member(new.organization_id, new.lead_id) then
    raise exception 'The lead must be an active team member' using errcode = '22023';
  end if;
  if new.stage = 'delivered' and (tg_op = 'INSERT' or old.stage is distinct from 'delivered') then
    new.delivered_at := now();
  elsif new.stage <> 'delivered' then
    new.delivered_at := null;
  end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end $$;
create trigger production_jobs_before_write before insert or update on public.production_jobs
  for each row execute function public.production_jobs_before_write();
create trigger production_jobs_org_lock before update on public.production_jobs
  for each row execute function public.prevent_org_change();
create trigger production_jobs_audit after insert or update or delete on public.production_jobs
  for each row execute function public.audit_row_change('production', 'title');

create or replace function public.production_assignments_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select organization_id into new.organization_id from public.production_jobs where id = new.job_id;
  if new.organization_id is null then
    raise exception 'Production job not found' using errcode = '23503';
  end if;
  if not public.is_staff_member(new.organization_id, new.user_id) then
    raise exception 'Crew members must be active team members' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger production_assignments_before_write before insert or update on public.production_assignments
  for each row execute function public.production_assignments_before_write();

-- ---------------------------------------------------------------------------
-- Media library
-- ---------------------------------------------------------------------------
create table public.media_assets (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  project_id       uuid references public.projects(id) on delete set null,
  title            text not null check (length(trim(title)) between 1 and 160),
  description      text check (description is null or length(description) <= 1000),
  tags             text[] not null default '{}' check (cardinality(tags) <= 20),
  kind             public.media_kind not null,
  storage_path     text not null unique check (length(storage_path) <= 500),
  file_name        text not null check (length(file_name) between 1 and 255),
  mime_type        text not null check (length(mime_type) <= 100),
  size_bytes       bigint not null check (size_bytes > 0 and size_bytes <= 209715200),
  width            integer check (width is null or width between 1 and 100000),
  height           integer check (height is null or height between 1 and 100000),
  duration_seconds numeric(10,2) check (duration_seconds is null or duration_seconds >= 0),
  uploaded_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index media_assets_org_created_idx on public.media_assets(organization_id, created_at desc);
create index media_assets_client_idx on public.media_assets(client_id);
create index media_assets_project_idx on public.media_assets(project_id);
create index media_assets_tags_idx on public.media_assets using gin(tags);

create or replace function public.media_kind_for(mime text)
returns public.media_kind language sql immutable as $$
  select case
    when mime like 'image/%' then 'image'::public.media_kind
    when mime like 'video/%' then 'video'::public.media_kind
    when mime like 'audio/%' then 'audio'::public.media_kind
    else 'document'::public.media_kind end
$$;

-- Lower-case, trimmed, de-duplicated tags in first-seen order.
create or replace function public.normalize_tags(tags text[])
returns text[] language sql immutable as $$
  select coalesce(array(
    select t from (
      select lower(trim(x)) as t, min(i) as first_seen
      from unnest(tags) with ordinality u(x, i)
      where length(trim(x)) between 1 and 40
      group by lower(trim(x))
    ) z order by first_seen), '{}')
$$;

create or replace function public.media_assets_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.studio_check_links(new.organization_id, new.client_id, new.project_id);
  if tg_op = 'INSERT' then
    if new.storage_path not like new.organization_id::text || '/media/' || new.client_id::text || '/%' then
      raise exception 'File path does not match the organization and client' using errcode = '22023';
    end if;
    new.kind := public.media_kind_for(new.mime_type);
    new.uploaded_by := coalesce(auth.uid(), new.uploaded_by);
    new.tags := public.normalize_tags(new.tags);
  else
    if new.client_id is distinct from old.client_id or new.storage_path is distinct from old.storage_path
       or new.file_name is distinct from old.file_name or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes or new.kind is distinct from old.kind
       or new.uploaded_by is distinct from old.uploaded_by or new.created_at is distinct from old.created_at then
      raise exception 'Only the title, description, tags, project and dimensions of a file can change' using errcode = '55000';
    end if;
    new.tags := public.normalize_tags(new.tags);
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger media_assets_before_write before insert or update on public.media_assets
  for each row execute function public.media_assets_before_write();
create trigger media_assets_org_lock before update on public.media_assets
  for each row execute function public.prevent_org_change();
create trigger media_assets_audit after insert or update or delete on public.media_assets
  for each row execute function public.audit_row_change('media', 'title');

-- ---------------------------------------------------------------------------
-- Approvals
-- ---------------------------------------------------------------------------
create table public.approval_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  deliverable_id   uuid references public.project_deliverables(id) on delete set null,
  content_item_id  uuid references public.content_items(id) on delete set null,
  title            text not null check (length(trim(title)) between 1 and 160),
  description      text check (description is null or length(description) <= 2000),
  audience         public.approval_audience not null default 'client',
  status           public.approval_status not null default 'pending',
  current_round    integer not null default 1 check (current_round >= 1),
  due_date         date,
  submitted_by     uuid references public.profiles(id) on delete set null,
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index approval_requests_org_status_idx on public.approval_requests(organization_id, status);
create index approval_requests_client_idx on public.approval_requests(client_id, audience);
create index approval_requests_project_idx on public.approval_requests(project_id);

create table public.approval_rounds (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  request_id       uuid not null references public.approval_requests(id) on delete cascade,
  round            integer not null check (round >= 1),
  note             text check (note is null or length(note) <= 2000),
  submitted_by     uuid references public.profiles(id) on delete set null,
  submitted_at     timestamptz not null default now(),
  unique (request_id, round)
);

create table public.approval_round_assets (
  round_id         uuid not null references public.approval_rounds(id) on delete cascade,
  asset_id         uuid not null references public.media_assets(id) on delete restrict,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  primary key (round_id, asset_id)
);
create index approval_round_assets_asset_idx on public.approval_round_assets(asset_id);

create table public.approval_decisions (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations(id) on delete cascade,
  request_id           uuid not null references public.approval_requests(id) on delete cascade,
  round                integer not null,
  kind                 public.approval_decision_kind not null,
  comment              text check (comment is null or length(comment) <= 5000),
  internal_only        boolean not null default false,
  by_client            boolean not null default false,
  recorded_for_client  boolean not null default false,
  decided_by           uuid references public.profiles(id) on delete set null,
  decided_at           timestamptz not null default now()
);
create index approval_decisions_request_idx on public.approval_decisions(request_id, decided_at);

-- History is immutable. (Rows still go when their organization, client or
-- project is deleted: those cascades run as the table owner.)
create or replace function public.approval_history_immutable()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Approval history cannot be changed' using errcode = '55000';
  end if;
  return old;
end $$;
create trigger approval_rounds_immutable before update on public.approval_rounds
  for each row execute function public.approval_history_immutable();
create trigger approval_decisions_immutable before update on public.approval_decisions
  for each row execute function public.approval_history_immutable();
create trigger approval_round_assets_immutable before update on public.approval_round_assets
  for each row execute function public.approval_history_immutable();

create trigger approval_requests_org_lock before update on public.approval_requests
  for each row execute function public.prevent_org_change();
create trigger approval_requests_audit after insert or update or delete on public.approval_requests
  for each row execute function public.audit_row_change('approval', 'title');

-- Keeps linked deliverables and content in step with the approval.
create or replace function public.approval_sync_links(p_request public.approval_requests)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_content public.content_status;
  v_deliv public.deliverable_status;
begin
  v_content := case p_request.status
    when 'pending' then 'in_review' when 'changes_requested' then 'changes_requested'
    when 'approved' then 'approved' else 'drafting' end;
  v_deliv := case p_request.status
    when 'pending' then 'in_review' when 'approved' then 'approved' else 'in_progress' end;
  perform set_config('aos.approval_sync', 'on', true);
  if p_request.content_item_id is not null then
    update public.content_items set status = v_content
    where id = p_request.content_item_id and status not in ('scheduled', 'published', 'cancelled') and status <> v_content;
  end if;
  if p_request.deliverable_id is not null then
    update public.project_deliverables set status = v_deliv
    where id = p_request.deliverable_id and status <> 'delivered' and status <> v_deliv;
  end if;
  perform set_config('aos.approval_sync', 'off', true);
end $$;

create or replace function public.approval_attach_assets(p_request public.approval_requests, p_round uuid, p_assets uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  if p_assets is null or cardinality(p_assets) = 0 then return; end if;
  if cardinality(p_assets) > 30 then
    raise exception 'Up to 30 files per round' using errcode = '22023';
  end if;
  select count(*) into v_count from public.media_assets
  where id = any(p_assets) and organization_id = p_request.organization_id and client_id = p_request.client_id;
  if v_count <> (select count(distinct a) from unnest(p_assets) a) then
    raise exception 'Files must come from this client''s media library' using errcode = '22023';
  end if;
  insert into public.approval_round_assets (round_id, asset_id, organization_id)
  select distinct p_round, a, p_request.organization_id from unnest(p_assets) a;
end $$;

create or replace function public.submit_approval(
  p_project uuid, p_title text, p_description text, p_audience public.approval_audience, p_due date,
  p_deliverable uuid, p_content uuid, p_note text, p_assets uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_project public.projects;
  r public.approval_requests;
  v_round uuid;
begin
  select * into v_project from public.projects where id = p_project;
  if v_project.id is null or not public.has_permission(v_project.organization_id, 'creative.write') then
    raise exception 'You cannot submit work for approval on this project' using errcode = '42501';
  end if;
  if p_deliverable is not null and not exists (select 1 from public.project_deliverables where id = p_deliverable and project_id = p_project) then
    raise exception 'The deliverable must belong to this project' using errcode = '22023';
  end if;
  if p_content is not null and not exists (select 1 from public.content_items where id = p_content and client_id = v_project.client_id) then
    raise exception 'The content item must belong to this client' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_assets), 0) = 0 and p_content is null then
    raise exception 'Attach at least one file, or link a content item to review' using errcode = '22023';
  end if;
  insert into public.approval_requests (organization_id, client_id, project_id, deliverable_id, content_item_id, title, description,
    audience, due_date, submitted_by)
  values (v_project.organization_id, v_project.client_id, p_project, p_deliverable, p_content, trim(p_title), nullif(trim(p_description), ''),
    coalesce(p_audience, 'client'), p_due, auth.uid())
  returning * into r;
  insert into public.approval_rounds (organization_id, request_id, round, note, submitted_by)
  values (r.organization_id, r.id, 1, nullif(trim(p_note), ''), auth.uid()) returning id into v_round;
  perform public.approval_attach_assets(r, v_round, p_assets);
  perform public.approval_sync_links(r);
  return r.id;
end $$;

create or replace function public.resubmit_approval(p_request uuid, p_note text, p_assets uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.approval_requests;
  v_round uuid;
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null or not public.has_permission(r.organization_id, 'creative.write') then
    raise exception 'Approval request not found' using errcode = '42501';
  end if;
  if r.status <> 'changes_requested' then
    raise exception 'Only requests with changes requested can be resubmitted' using errcode = '55000';
  end if;
  if coalesce(cardinality(p_assets), 0) = 0 and r.content_item_id is null then
    raise exception 'Attach the revised files' using errcode = '22023';
  end if;
  update public.approval_requests
  set status = 'pending', current_round = current_round + 1, decided_at = null, updated_at = now()
  where id = r.id returning * into r;
  insert into public.approval_rounds (organization_id, request_id, round, note, submitted_by)
  values (r.organization_id, r.id, r.current_round, nullif(trim(p_note), ''), auth.uid()) returning id into v_round;
  perform public.approval_attach_assets(r, v_round, p_assets);
  perform public.approval_sync_links(r);
end $$;

-- Comment, approve, request changes or reject. Clients act on their own
-- client-facing requests; staff need approvals.review to decide (and may only
-- comment otherwise). Nobody approves work they submitted themselves.
create or replace function public.decide_approval(p_request uuid, p_kind public.approval_decision_kind, p_comment text, p_internal boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.approval_requests;
  v_is_client boolean;
  v_is_reviewer boolean;
  v_is_staff boolean;
  v_submitter uuid;
  v_comment text := nullif(trim(p_comment), '');
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null then
    raise exception 'Approval request not found' using errcode = '42501';
  end if;
  v_is_client := r.audience = 'client' and coalesce(public.portal_client_id(r.organization_id) = r.client_id, false);
  v_is_reviewer := public.has_permission(r.organization_id, 'approvals.review');
  v_is_staff := public.has_permission(r.organization_id, 'creative.read') or v_is_reviewer;
  if not (v_is_client or v_is_staff) then
    raise exception 'Approval request not found' using errcode = '42501';
  end if;
  if r.status = 'withdrawn' then
    raise exception 'This request was withdrawn' using errcode = '55000';
  end if;
  if v_is_client and coalesce(p_internal, false) then
    raise exception 'Clients cannot post internal notes' using errcode = '42501';
  end if;

  if p_kind = 'comment' then
    if v_comment is null then
      raise exception 'Write a comment' using errcode = '22023';
    end if;
  else
    if not (v_is_client or v_is_reviewer) then
      raise exception 'You can comment, but only an approver can decide' using errcode = '42501';
    end if;
    if r.status <> 'pending' then
      raise exception 'This round has already been decided' using errcode = '55000';
    end if;
    select submitted_by into v_submitter from public.approval_rounds where request_id = r.id and round = r.current_round;
    if not v_is_client and v_submitter = auth.uid() then
      raise exception 'You cannot approve or reject work you submitted' using errcode = '42501';
    end if;
    if p_kind in ('changes_requested', 'rejected') and (v_comment is null or length(v_comment) < 3) then
      raise exception 'Explain what needs to change' using errcode = '22023';
    end if;
    if coalesce(p_internal, false) then
      raise exception 'Decisions are visible to everyone on the request' using errcode = '22023';
    end if;
  end if;

  insert into public.approval_decisions (organization_id, request_id, round, kind, comment, internal_only, by_client,
    recorded_for_client, decided_by)
  values (r.organization_id, r.id, r.current_round, p_kind, v_comment,
    coalesce(p_internal, false) and not v_is_client, v_is_client,
    p_kind <> 'comment' and not v_is_client and r.audience = 'client', auth.uid());

  if p_kind <> 'comment' then
    update public.approval_requests set status = p_kind::text::public.approval_status, decided_at = now(), updated_at = now()
    where id = r.id returning * into r;
    perform public.approval_sync_links(r);
  end if;
end $$;

create or replace function public.withdraw_approval(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.approval_requests;
begin
  select * into r from public.approval_requests where id = p_request for update;
  if r.id is null or not public.has_permission(r.organization_id, 'creative.write') then
    raise exception 'Approval request not found' using errcode = '42501';
  end if;
  if r.status not in ('pending', 'changes_requested') then
    raise exception 'Only open requests can be withdrawn' using errcode = '55000';
  end if;
  update public.approval_requests set status = 'withdrawn', decided_at = now(), updated_at = now()
  where id = r.id returning * into r;
  perform public.approval_sync_links(r);
end $$;

-- ---------------------------------------------------------------------------
-- Visibility helpers for the portal
-- ---------------------------------------------------------------------------
create or replace function public.can_view_approval(p_request uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.approval_requests r
    where r.id = p_request and (
      public.has_permission(r.organization_id, 'creative.read')
      or public.has_permission(r.organization_id, 'approvals.review')
      or (r.audience = 'client' and r.client_id = public.portal_client_id(r.organization_id))
    )
  )
$$;

create or replace function public.can_view_media(p_asset uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.media_assets a
    where a.id = p_asset and (
      public.has_permission(a.organization_id, 'creative.read')
      or exists (
        select 1 from public.approval_round_assets ra
        join public.approval_rounds rd on rd.id = ra.round_id
        join public.approval_requests r on r.id = rd.request_id
        where ra.asset_id = a.id and r.audience = 'client' and r.status <> 'withdrawn'
          and r.client_id = public.portal_client_id(a.organization_id)
      )
    )
  )
$$;

create or replace function public.can_read_media_object(object_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.media_assets a where a.storage_path = object_name and public.can_view_media(a.id))
$$;

-- Upload paths: {org}/media/{client of that org}/... and creative.write.
create or replace function public.can_write_media_object(object_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  parts text[] := storage.foldername(object_name);
  v_org uuid := public.try_uuid(parts[1]);
begin
  return v_org is not null and parts[2] = 'media'
    and public.has_permission(v_org, 'creative.write')
    and exists (select 1 from public.clients c where c.id = public.try_uuid(parts[3]) and c.organization_id = v_org);
end $$;

-- ---------------------------------------------------------------------------
-- Activity feed permissions (Phase 3 function + studio entities)
-- ---------------------------------------------------------------------------
create or replace function public.activities_set_permission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_perm text;
begin
  v_perm := case new.entity_type
    when 'client' then 'clients.read' when 'project' then 'projects.read' when 'task' then 'tasks.read'
    when 'event' then 'calendar.read' when 'invoice' then 'invoices.read' when 'payment' then 'invoices.read'
    when 'member' then 'team.read' when 'organization' then 'settings.manage'
    when 'milestone' then 'projects.read' when 'deliverable' then 'projects.read'
    when 'revenue' then 'finance.read' when 'expense' then 'finance.read'
    when 'content' then 'creative.read' when 'production' then 'creative.read'
    when 'media' then 'creative.read' when 'approval' then 'creative.read'
    else null end;
  if v_perm is null and new.entity_type in ('comment', 'attachment') then
    if new.entity_type = 'comment' then
      select case when task_id is not null then 'tasks.read' else 'projects.read' end into v_perm
      from public.comments where id = new.entity_id;
    else
      select case when task_id is not null then 'tasks.read' when project_id is not null then 'projects.read' else 'clients.read' end
      into v_perm from public.attachments where id = new.entity_id;
    end if;
    v_perm := coalesce(v_perm, 'audit.read');
  end if;
  new.required_permission := coalesce(v_perm, 'audit.read');
  if new.entity_type = 'comment' and new.entity_label is not null then
    new.entity_label := left(new.entity_label, 80);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.content_items enable row level security;
alter table public.production_jobs enable row level security;
alter table public.production_assignments enable row level security;
alter table public.media_assets enable row level security;
alter table public.approval_requests enable row level security;
alter table public.approval_rounds enable row level security;
alter table public.approval_round_assets enable row level security;
alter table public.approval_decisions enable row level security;

-- Content: staff only. Portal clients get client-safe columns of approved
-- content through portal_content().
create policy content_select on public.content_items for select to authenticated
  using (public.has_permission(organization_id, 'creative.read'));
create policy content_insert on public.content_items for insert to authenticated
  with check (public.has_permission(organization_id, 'creative.write'));
create policy content_update on public.content_items for update to authenticated
  using (public.has_permission(organization_id, 'creative.write'))
  with check (public.has_permission(organization_id, 'creative.write'));
create policy content_delete on public.content_items for delete to authenticated
  using (public.has_permission(organization_id, 'creative.write'));

create policy production_select on public.production_jobs for select to authenticated
  using (public.has_permission(organization_id, 'creative.read'));
create policy production_write on public.production_jobs for all to authenticated
  using (public.has_permission(organization_id, 'creative.write'))
  with check (public.has_permission(organization_id, 'creative.write'));
create policy production_assign_select on public.production_assignments for select to authenticated
  using (public.has_permission(organization_id, 'creative.read'));
create policy production_assign_write on public.production_assignments for all to authenticated
  using (public.has_permission(organization_id, 'creative.write'))
  with check (public.has_permission(organization_id, 'creative.write'));

create policy media_select on public.media_assets for select to authenticated
  using (public.has_permission(organization_id, 'creative.read') or public.can_view_media(id));
create policy media_insert on public.media_assets for insert to authenticated
  with check (public.has_permission(organization_id, 'creative.write'));
create policy media_update on public.media_assets for update to authenticated
  using (public.has_permission(organization_id, 'creative.write'))
  with check (public.has_permission(organization_id, 'creative.write'));
create policy media_delete on public.media_assets for delete to authenticated
  using (public.has_permission(organization_id, 'creative.write'));

-- Approvals: read-only through RLS; all writes go through the functions above.
create policy approvals_select on public.approval_requests for select to authenticated
  using (public.can_view_approval(id));
create policy approval_rounds_select on public.approval_rounds for select to authenticated
  using (public.can_view_approval(request_id));
create policy approval_round_assets_select on public.approval_round_assets for select to authenticated
  using (exists (select 1 from public.approval_rounds rd where rd.id = round_id and public.can_view_approval(rd.request_id)));
create policy approval_decisions_select on public.approval_decisions for select to authenticated
  using (public.can_view_approval(request_id)
    and (not internal_only or public.has_permission(organization_id, 'creative.read') or public.has_permission(organization_id, 'approvals.review')));

-- ---------------------------------------------------------------------------
-- Storage: private "media" bucket, {org}/media/{client}/{random}/{file}
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 209715200, array[
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'video/mp4', 'video/quicktime', 'video/webm',
  'audio/mpeg', 'audio/wav', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "media objects read" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (
    ((storage.foldername(name))[2] = 'media' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'creative.read'))
    or public.can_read_media_object(name)));
create policy "media objects insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.can_write_media_object(name));
create policy "media objects delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[2] = 'media'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'creative.write'));

-- Today's date in the organization's time zone.
create or replace function public.org_today(p_org uuid)
returns date language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select timezone from public.organizations where id = p_org), 'UTC'))::date
$$;

-- ---------------------------------------------------------------------------
-- Client portal (SECURITY DEFINER, scoped to the caller's own client; only
-- client-safe columns: no budgets, internal notes or team details).
-- ---------------------------------------------------------------------------
create or replace function public.portal_summary(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_client uuid := public.portal_client_id(p_org);
begin
  if v_client is null then
    raise exception 'Portal access only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'client', (select jsonb_build_object('id', c.id, 'name', c.name, 'logo_url', c.logo_url) from public.clients c where c.id = v_client),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'type', p.type, 'status', p.status,
        'start_date', p.start_date, 'end_date', p.end_date,
        'deliverables_total', (select count(*) from public.project_deliverables d where d.project_id = p.id),
        'deliverables_done', (select count(*) from public.project_deliverables d where d.project_id = p.id and d.status in ('approved', 'delivered'))
      ) order by (p.status in ('completed', 'cancelled')), p.end_date nulls last, p.name)
      from public.projects p where p.client_id = v_client and p.organization_id = p_org and p.status <> 'cancelled'), '[]'::jsonb),
    'deliverables', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'project_id', d.project_id, 'project_name', p.name, 'status', d.status,
        'quantity', d.quantity, 'due_date', d.due_date, 'delivered_at', d.delivered_at
      ) order by d.due_date nulls last, d.title)
      from public.project_deliverables d join public.projects p on p.id = d.project_id
      where p.client_id = v_client and p.organization_id = p_org and p.status <> 'cancelled'), '[]'::jsonb),
    'pending_approvals', (select count(*) from public.approval_requests r
      where r.client_id = v_client and r.organization_id = p_org and r.audience = 'client' and r.status = 'pending')
  );
end $$;

create or replace function public.portal_invoices(p_org uuid)
returns table (id uuid, invoice_number text, status text, issue_date date, due_date date, currency char(3),
  total text, amount_paid text, balance_due text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_client uuid := public.portal_client_id(p_org);
begin
  if v_client is null then
    raise exception 'Portal access only' using errcode = '42501';
  end if;
  return query
  select i.id, i.invoice_number,
    case when i.status = 'sent' and i.due_date < public.org_today(p_org) then 'overdue' else i.status::text end, i.issue_date, i.due_date, i.currency,
    i.total::text, i.amount_paid::text, i.balance_due::text
  from public.invoices i
  where i.organization_id = p_org and i.client_id = v_client and i.status <> 'draft'
  order by i.issue_date desc, i.invoice_number desc;
end $$;

create or replace function public.portal_content(p_org uuid, p_from date, p_to date)
returns table (id uuid, title text, platform text, content_type text, publish_date date, publish_time time,
  caption text, status text, published_url text, project_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_client uuid := public.portal_client_id(p_org);
begin
  if v_client is null then
    raise exception 'Portal access only' using errcode = '42501';
  end if;
  return query
  select c.id, c.title, c.platform::text, c.content_type::text, c.publish_date, c.publish_time,
    c.caption, c.status::text, c.published_url, p.name
  from public.content_items c left join public.projects p on p.id = c.project_id
  where c.organization_id = p_org and c.client_id = v_client
    and c.status in ('approved', 'scheduled', 'published')
    and c.publish_date between p_from and p_to
  order by c.publish_date, c.publish_time nulls last, c.title;
end $$;

-- One issued invoice of the caller's client, in the shape the PDF renderer
-- uses, plus the billing details printed on it. Internal payment notes are omitted.
create or replace function public.portal_invoice(p_org uuid, p_invoice uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_client uuid := public.portal_client_id(p_org);
  i public.invoices;
begin
  if v_client is null then
    raise exception 'Portal access only' using errcode = '42501';
  end if;
  select * into i from public.invoices
  where id = p_invoice and organization_id = p_org and client_id = v_client and status <> 'draft';
  if i.id is null then return null; end if;
  return jsonb_build_object(
    'invoice', jsonb_build_object(
      'id', i.id, 'invoice_number', i.invoice_number,
      'status', case when i.status = 'sent' and i.due_date < public.org_today(p_org) then 'overdue' else i.status::text end, 'issue_date', i.issue_date, 'due_date', i.due_date,
      'currency', i.currency, 'exchange_rate', i.exchange_rate::text, 'discount_amount', i.discount_amount::text,
      'subtotal', i.subtotal::text, 'tax_total', i.tax_total::text, 'total', i.total::text, 'amount_paid', i.amount_paid::text,
      'balance_due', i.balance_due::text, 'total_base', i.total_base::text, 'notes', i.notes, 'terms', i.terms,
      'sent_at', i.sent_at, 'cancelled_at', i.cancelled_at, 'cancel_reason', i.cancel_reason, 'created_at', i.created_at,
      'client', (select jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'address', c.address) from public.clients c where c.id = i.client_id),
      'project', (select jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind) from public.projects p where p.id = i.project_id),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', it.id, 'description', it.description, 'quantity', it.quantity::text,
          'unit_price', it.unit_price::text, 'tax_rate', it.tax_rate::text, 'line_subtotal', it.line_subtotal::text,
          'line_tax', it.line_tax::text, 'position', it.position) order by it.position)
        from public.invoice_items it where it.invoice_id = i.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(jsonb_build_object('id', pm.id, 'amount', pm.amount::text, 'currency', pm.currency,
          'paid_at', pm.paid_at, 'method', pm.method, 'reference', pm.reference, 'notes', null, 'voided_at', pm.voided_at,
          'void_reason', null, 'exchange_rate', pm.exchange_rate::text) order by pm.paid_at desc)
        from public.payments pm where pm.invoice_id = i.id and pm.voided_at is null), '[]'::jsonb)
    ),
    'org', (select jsonb_build_object('name', o.name, 'tagline', o.tagline) from public.organizations o where o.id = p_org),
    'profile', (select jsonb_build_object('billing_email', f.billing_email, 'billing_address', f.billing_address,
        'tax_registration_number', f.tax_registration_number) from public.financial_profiles f where f.client_id = i.client_id)
  );
end $$;

-- The content item linked to a client-facing request, client-safe columns only.
create or replace function public.portal_request_content(p_request uuid)
returns table (id uuid, title text, platform text, publish_date date, status text, caption text)
language sql stable security definer set search_path = public as $$
  select c.id, c.title, c.platform::text, c.publish_date, c.status::text, c.caption
  from public.approval_requests r join public.content_items c on c.id = r.content_item_id
  where r.id = p_request and r.audience = 'client' and r.status <> 'withdrawn'
    and r.client_id = public.portal_client_id(r.organization_id)
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'portal_client_id(uuid)', 'is_staff_member(uuid, uuid)', 'studio_check_links(uuid, uuid, uuid)',
    'submit_approval(uuid, text, text, public.approval_audience, date, uuid, uuid, text, uuid[])',
    'resubmit_approval(uuid, text, uuid[])',
    'decide_approval(uuid, public.approval_decision_kind, text, boolean)',
    'withdraw_approval(uuid)', 'can_view_approval(uuid)', 'can_view_media(uuid)', 'can_read_media_object(text)', 'can_write_media_object(text)',
    'portal_summary(uuid)', 'portal_invoices(uuid)', 'portal_content(uuid, date, date)', 'portal_invoice(uuid, uuid)', 'org_today(uuid)', 'portal_request_content(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- Internal helpers: not callable through the API.
  foreach f in array array[
    'approval_sync_links(public.approval_requests)',
    'approval_attach_assets(public.approval_requests, uuid, uuid[])'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;
