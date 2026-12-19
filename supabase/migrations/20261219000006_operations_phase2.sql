-- =============================================================================
-- AgencyOS — Migration 0006: Operations (Phase 2)
-- Team availability, project milestones and deliverables, comments, file
-- attachments (Supabase Storage), client/project financial summaries.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.try_uuid(v text)
returns uuid language plpgsql immutable as $$
begin
  return v::uuid;
exception when others then
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Team availability
-- `is_available` is kept (dashboard uses it) and derived from `availability`.
-- ---------------------------------------------------------------------------
create type public.availability_status as enum ('available', 'busy', 'on_leave', 'unavailable');

alter table public.organization_members
  add column availability public.availability_status not null default 'available',
  add column availability_note text check (availability_note is null or length(availability_note) <= 200),
  add column available_from date;

update public.organization_members set availability = case when is_available then 'available' else 'unavailable' end::public.availability_status;

create or replace function public.members_sync_availability()
returns trigger language plpgsql as $$
begin
  new.is_available := new.availability in ('available', 'busy');
  if new.availability in ('available', 'busy') then
    new.available_from := null;
  end if;
  return new;
end $$;
create trigger organization_members_sync_availability before insert or update on public.organization_members
  for each row execute function public.members_sync_availability();

-- Members may update their own availability (and nothing else) without team.manage.
create policy members_update_self on public.organization_members for update to authenticated
  using (user_id = auth.uid() and status = 'active')
  with check (user_id = auth.uid());

create or replace function public.guard_member_self_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.user_id = auth.uid()
     and not public.has_permission(old.organization_id, 'team.manage')
     and not public.has_permission(old.organization_id, 'users.manage') then
    if (to_jsonb(new) - array['availability','availability_note','available_from','is_available','updated_at'])
       is distinct from (to_jsonb(old) - array['availability','availability_note','available_from','is_available','updated_at']) then
      raise exception 'You can only change your own availability' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger organization_members_guard_self before update on public.organization_members
  for each row execute function public.guard_member_self_update();

-- ---------------------------------------------------------------------------
-- Project milestones
-- ---------------------------------------------------------------------------
create table public.project_milestones (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  title            text not null check (length(trim(title)) between 1 and 160),
  description      text check (description is null or length(description) <= 2000),
  due_date         date,
  completed_at     timestamptz,
  position         integer not null default 0,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index project_milestones_project_idx on public.project_milestones(project_id, position);
create index project_milestones_org_due_idx on public.project_milestones(organization_id, due_date);
create trigger project_milestones_same_org before insert or update of project_id, organization_id on public.project_milestones
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger project_milestones_updated_at before update on public.project_milestones
  for each row execute function public.set_updated_at();
create trigger project_milestones_audit after insert or update or delete on public.project_milestones
  for each row execute function public.audit_row_change('milestone', 'title');
create trigger project_milestones_org_lock before update on public.project_milestones
  for each row execute function public.prevent_org_change();

-- ---------------------------------------------------------------------------
-- Project deliverables
-- ---------------------------------------------------------------------------
create type public.deliverable_status as enum ('not_started', 'in_progress', 'in_review', 'approved', 'delivered');

create table public.project_deliverables (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  title            text not null check (length(trim(title)) between 1 and 160),
  description      text check (description is null or length(description) <= 2000),
  quantity         integer not null default 1 check (quantity between 1 and 10000),
  due_date         date,
  status           public.deliverable_status not null default 'not_started',
  assignee_id      uuid references public.profiles(id) on delete set null,
  delivered_at     timestamptz,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index project_deliverables_project_idx on public.project_deliverables(project_id);
create trigger project_deliverables_same_org before insert or update of project_id, organization_id on public.project_deliverables
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger project_deliverables_updated_at before update on public.project_deliverables
  for each row execute function public.set_updated_at();
create trigger project_deliverables_audit after insert or update or delete on public.project_deliverables
  for each row execute function public.audit_row_change('deliverable', 'title');
create trigger project_deliverables_org_lock before update on public.project_deliverables
  for each row execute function public.prevent_org_change();

create or replace function public.deliverables_before_write()
returns trigger language plpgsql as $$
begin
  if new.status = 'delivered' and (tg_op = 'INSERT' or old.status is distinct from 'delivered') then
    new.delivered_at := now();
  elsif new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  return new;
end $$;
create trigger project_deliverables_before_write before insert or update on public.project_deliverables
  for each row execute function public.deliverables_before_write();

-- ---------------------------------------------------------------------------
-- Comments (on projects or tasks)
-- ---------------------------------------------------------------------------
create table public.comments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  project_id       uuid references public.projects(id) on delete cascade,
  task_id          uuid references public.tasks(id) on delete cascade,
  author_id        uuid references public.profiles(id) on delete set null default auth.uid(),
  body             text not null check (length(trim(body)) between 1 and 5000),
  edited_at        timestamptz,
  created_at       timestamptz not null default now(),
  check (num_nonnulls(project_id, task_id) = 1)
);
create index comments_project_idx on public.comments(project_id, created_at);
create index comments_task_idx on public.comments(task_id, created_at);
create trigger comments_same_org_project before insert or update of project_id, organization_id on public.comments
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger comments_same_org_task before insert or update of task_id, organization_id on public.comments
  for each row execute function public.enforce_same_org('tasks', 'task_id');

-- Only the body can change, and only by its author; edits are timestamped.
create or replace function public.comments_guard_update()
returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - array['body','edited_at']) is distinct from (to_jsonb(old) - array['body','edited_at']) then
    raise exception 'Only the comment text can be edited' using errcode = '42501';
  end if;
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end $$;
create trigger comments_guard_update before update on public.comments
  for each row execute function public.comments_guard_update();
create trigger comments_audit after insert or update or delete on public.comments
  for each row execute function public.audit_row_change('comment', 'body');

-- ---------------------------------------------------------------------------
-- Attachments (files in the private `attachments` Storage bucket)
-- Object path: {organization_id}/{clients|projects|tasks}/{entity_id}/{uuid}/{file name}
-- ---------------------------------------------------------------------------
create table public.attachments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid references public.clients(id) on delete cascade,
  project_id       uuid references public.projects(id) on delete cascade,
  task_id          uuid references public.tasks(id) on delete cascade,
  storage_path     text not null unique,
  file_name        text not null check (length(file_name) between 1 and 255),
  mime_type        text,
  size_bytes       bigint not null check (size_bytes >= 0),
  uploaded_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  check (num_nonnulls(client_id, project_id, task_id) = 1)
);
create index attachments_client_idx on public.attachments(client_id);
create index attachments_project_idx on public.attachments(project_id);
create index attachments_task_idx on public.attachments(task_id);
create trigger attachments_same_org_client before insert on public.attachments
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger attachments_same_org_project before insert on public.attachments
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger attachments_same_org_task before insert on public.attachments
  for each row execute function public.enforce_same_org('tasks', 'task_id');
create trigger attachments_audit after insert or delete on public.attachments
  for each row execute function public.audit_row_change('attachment', 'file_name');

-- The storage path must match the organization and the record it is attached to.
create or replace function public.attachments_check_path()
returns trigger language plpgsql as $$
declare
  v_expected text := new.organization_id::text || '/' ||
    case when new.client_id is not null then 'clients/' || new.client_id
         when new.project_id is not null then 'projects/' || new.project_id
         else 'tasks/' || new.task_id end || '/';
begin
  if left(new.storage_path, length(v_expected)) <> v_expected then
    raise exception 'Attachment path does not match its record' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger attachments_check_path before insert on public.attachments
  for each row execute function public.attachments_check_path();

-- Attachments are immutable: delete and re-upload instead.
create or replace function public.attachments_no_update()
returns trigger language plpgsql as $$
begin
  raise exception 'Attachments cannot be modified' using errcode = '55000';
end $$;
create trigger attachments_no_update before update on public.attachments
  for each row execute function public.attachments_no_update();

-- ---------------------------------------------------------------------------
-- Activity permissions for the new entity types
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
    else null end;
  if v_perm is null and new.entity_type in ('comment', 'attachment') then
    if new.entity_type = 'comment' then
      select case when task_id is not null then 'tasks.read' else 'projects.read' end into v_perm
      from public.comments where id = new.entity_id;
    else
      select case when task_id is not null then 'tasks.read' when project_id is not null then 'projects.read' else 'clients.read' end
      into v_perm from public.attachments where id = new.entity_id;
    end if;
    -- Row already deleted: fall back to the stricter audit permission.
    v_perm := coalesce(v_perm, 'audit.read');
  end if;
  new.required_permission := coalesce(v_perm, 'audit.read');
  -- Comment bodies are not copied into the feed beyond a short excerpt.
  if new.entity_type = 'comment' and new.entity_label is not null then
    new.entity_label := left(new.entity_label, 80);
  end if;
  return new;
end $$;

-- Comments and attachments on tasks carry the task's project/client in the feed.
create or replace function public.activities_fill_task_context()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.entity_type in ('comment', 'attachment') and new.project_id is null and new.client_id is null then
    select t.project_id, t.client_id into new.project_id, new.client_id
    from public.tasks t
    where t.id = coalesce(
      (select task_id from public.comments where id = new.entity_id),
      (select task_id from public.attachments where id = new.entity_id));
  end if;
  return new;
end $$;
create trigger activities_fill_task_context before insert on public.activities
  for each row execute function public.activities_fill_task_context();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.project_milestones enable row level security;
alter table public.project_deliverables enable row level security;
alter table public.comments enable row level security;
alter table public.attachments enable row level security;

create policy milestones_select on public.project_milestones for select to authenticated
  using (public.has_permission(organization_id, 'projects.read'));
create policy milestones_write on public.project_milestones for all to authenticated
  using (public.has_permission(organization_id, 'projects.write'))
  with check (public.has_permission(organization_id, 'projects.write'));

create policy deliverables_select on public.project_deliverables for select to authenticated
  using (public.has_permission(organization_id, 'projects.read'));
create policy deliverables_write on public.project_deliverables for all to authenticated
  using (public.has_permission(organization_id, 'projects.write'))
  with check (public.has_permission(organization_id, 'projects.write'));

-- Anyone who can read the project/task can discuss it.
create or replace function public.can_read_thread(org uuid, p_project uuid, p_task uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_org_staff(org) and case
    when p_task is not null then public.has_permission(org, 'tasks.read')
    when p_project is not null then public.has_permission(org, 'projects.read')
    else false end
$$;
revoke execute on function public.can_read_thread(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_read_thread(uuid, uuid, uuid) to authenticated;

create policy comments_select on public.comments for select to authenticated
  using (public.can_read_thread(organization_id, project_id, task_id));
create policy comments_insert on public.comments for insert to authenticated
  with check (author_id = auth.uid() and public.can_read_thread(organization_id, project_id, task_id));
create policy comments_update on public.comments for update to authenticated
  using (author_id = auth.uid() and public.can_read_thread(organization_id, project_id, task_id))
  with check (author_id = auth.uid());
create policy comments_delete on public.comments for delete to authenticated
  using (
    (author_id = auth.uid() and public.can_read_thread(organization_id, project_id, task_id))
    or (task_id is not null and public.has_permission(organization_id, 'tasks.delete'))
    or (project_id is not null and public.has_permission(organization_id, 'projects.delete'))
  );

create or replace function public.attachment_permission(p_client uuid, p_project uuid, p_task uuid, p_action text)
returns text language sql immutable as $$
  select case when p_task is not null then 'tasks.' when p_project is not null then 'projects.' else 'clients.' end || p_action
$$;

create policy attachments_select on public.attachments for select to authenticated
  using (public.has_permission(organization_id, public.attachment_permission(client_id, project_id, task_id, 'read')));
create policy attachments_insert on public.attachments for insert to authenticated
  with check (uploaded_by = auth.uid()
    and public.has_permission(organization_id, public.attachment_permission(client_id, project_id, task_id, 'write')));
create policy attachments_delete on public.attachments for delete to authenticated
  using (public.has_permission(organization_id, public.attachment_permission(client_id, project_id, task_id, 'write')));

-- ---------------------------------------------------------------------------
-- Storage buckets and object policies
-- attachments   private; read via short-lived signed URLs.
-- brand-assets  public-read client logos and team avatars (non-confidential).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 26214400, null)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-assets', 'brand-assets', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- attachments: {org}/{module}/{entity}/{uuid}/{file}; module ∈ clients|projects|tasks
create policy "attachments objects read" on storage.objects for select to authenticated
  using (bucket_id = 'attachments'
    and (storage.foldername(name))[2] in ('clients', 'projects', 'tasks')
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), (storage.foldername(name))[2] || '.read'));
create policy "attachments objects insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
    and (storage.foldername(name))[2] in ('clients', 'projects', 'tasks')
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), (storage.foldername(name))[2] || '.write'));
create policy "attachments objects delete" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments'
    and (storage.foldername(name))[2] in ('clients', 'projects', 'tasks')
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), (storage.foldername(name))[2] || '.write'));

-- brand-assets: {org}/logos/{client}/{file} needs clients.write;
--               {org}/avatars/{user}/{file} is the user themself or team.manage.
create or replace function public.can_write_brand_asset(object_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select case (storage.foldername(object_name))[2]
    when 'logos' then public.has_permission(public.try_uuid((storage.foldername(object_name))[1]), 'clients.write')
    when 'avatars' then public.is_org_staff(public.try_uuid((storage.foldername(object_name))[1]))
      and ((storage.foldername(object_name))[3] = auth.uid()::text
           or public.has_permission(public.try_uuid((storage.foldername(object_name))[1]), 'team.manage'))
    else false end
$$;
revoke execute on function public.can_write_brand_asset(text) from public, anon;
grant execute on function public.can_write_brand_asset(text) to authenticated;

create policy "brand assets read" on storage.objects for select to authenticated
  using (bucket_id = 'brand-assets' and public.is_org_member(public.try_uuid((storage.foldername(name))[1])));
create policy "brand assets insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'brand-assets' and public.can_write_brand_asset(name));
create policy "brand assets delete" on storage.objects for delete to authenticated
  using (bucket_id = 'brand-assets' and public.can_write_brand_asset(name));

-- ---------------------------------------------------------------------------
-- Financial summaries (SECURITY INVOKER: RLS on invoices/payments applies, so
-- a caller without invoices.read gets empty figures). Money travels as text.
-- ---------------------------------------------------------------------------
create or replace function public.client_financial_summary(p_client uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  with inv as (
    select * from public.invoices where client_id = p_client and status <> 'cancelled' and status <> 'draft'
  ), pay as (
    select * from public.payments where client_id = p_client and voided_at is null
  )
  select jsonb_build_object(
    'base_currency', (select o.base_currency from public.clients c join public.organizations o on o.id = c.organization_id where c.id = p_client),
    'invoiced_base',    (select coalesce(sum(total_base), 0)::text from inv),
    'collected_base',   (select coalesce(sum(amount_base), 0)::text from pay),
    'outstanding_base', (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from inv where status in ('sent', 'partially_paid', 'overdue')),
    'overdue_base',     (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from inv where status = 'overdue'),
    'invoice_count',    (select count(*) from inv),
    'draft_count',      (select count(*) from public.invoices where client_id = p_client and status = 'draft'),
    'last_payment_at',  (select max(paid_at) from pay),
    'budgets', coalesce((
      select jsonb_agg(jsonb_build_object('currency', currency, 'total', total::text) order by currency)
      from (select currency, sum(budget) total from public.projects where client_id = p_client and budget is not null and status <> 'cancelled' group by currency) b
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.client_financial_summary(uuid) from public, anon;
grant execute on function public.client_financial_summary(uuid) to authenticated;

create or replace function public.project_financial_summary(p_project uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  with inv as (
    select * from public.invoices where project_id = p_project and status not in ('cancelled', 'draft')
  )
  select jsonb_build_object(
    'invoiced_base',    (select coalesce(sum(total_base), 0)::text from inv),
    'collected_base',   (select coalesce(sum(p.amount_base), 0)::text from public.payments p join inv on inv.id = p.invoice_id where p.voided_at is null),
    'outstanding_base', (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from inv where status in ('sent', 'partially_paid', 'overdue')),
    'invoice_count',    (select count(*) from inv)
  )
$$;
revoke execute on function public.project_financial_summary(uuid) from public, anon;
grant execute on function public.project_financial_summary(uuid) to authenticated;

-- Kanban ordering helper index.
create index tasks_org_status_position_idx on public.tasks(organization_id, status, position);

-- ---------------------------------------------------------------------------
-- Profile images
-- avatar_url may only point at the uploader's own avatar folder in the public
-- brand-assets bucket (no arbitrary external URLs). Team managers set another
-- member's image through set_member_avatar(); profiles stay self-update only.
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_avatar()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.avatar_url is not null and new.avatar_url is distinct from old.avatar_url
     and new.avatar_url !~ ('^https?://[^[:space:]/]+(:[0-9]+)?/storage/v1/object/public/brand-assets/[0-9a-f-]{36}/avatars/'
                            || new.id::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'Profile images must be uploaded through AgencyOS' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger profiles_guard_avatar before update of avatar_url on public.profiles
  for each row execute function public.guard_profile_avatar();

create or replace function public.set_member_avatar(p_org uuid, p_user uuid, p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_org_staff(p_org) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_user <> auth.uid() and not public.has_permission(p_org, 'team.manage') then
    raise exception 'You can only change your own profile image' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = p_user and m.role <> 'client') then
    raise exception 'Team member not found' using errcode = 'P0002';
  end if;
  if p_url is not null and position('/brand-assets/' || p_org::text || '/avatars/' || p_user::text || '/' in p_url) = 0 then
    raise exception 'Profile images must be stored in this organization' using errcode = '22023';
  end if;
  update public.profiles set avatar_url = p_url where id = p_user;
end $$;
revoke execute on function public.set_member_avatar(uuid, uuid, text) from public, anon;
grant execute on function public.set_member_avatar(uuid, uuid, text) to authenticated;
