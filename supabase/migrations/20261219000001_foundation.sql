-- =============================================================================
-- AgencyOS — Migration 0001: Foundation
-- Multi-tenant core: organizations, profiles, memberships, roles & permissions,
-- audit trail and activity feed. Every organization-owned table carries an
-- organization_id and is protected by Row Level Security.
-- =============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'owner',               -- Owner / Admin
  'operations_manager',
  'account_manager',
  'creative_director',
  'designer',            -- Designer / Editor
  'photographer',        -- Photographer / Videographer
  'finance_manager',
  'client'               -- External client (portal access only)
);

create type public.member_status as enum ('active', 'invited', 'suspended');
create type public.employment_type as enum ('employee', 'freelancer', 'contractor', 'external');

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Currencies (global reference data)
-- ---------------------------------------------------------------------------
create table public.currencies (
  code        char(3) primary key check (code ~ '^[A-Z]{3}$'),
  name        text not null,
  symbol      text not null,
  decimals    smallint not null default 2 check (decimals between 0 and 4),
  is_active   boolean not null default true
);

insert into public.currencies (code, name, symbol, decimals) values
  ('EGP', 'Egyptian Pound', 'E£', 2),
  ('USD', 'US Dollar', '$', 2),
  ('EUR', 'Euro', '€', 2),
  ('GBP', 'British Pound', '£', 2),
  ('SAR', 'Saudi Riyal', 'SAR', 2),
  ('AED', 'UAE Dirham', 'AED', 2);

-- ---------------------------------------------------------------------------
-- Organizations
-- ---------------------------------------------------------------------------
create table public.organizations (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 2 and 120),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  tagline        text,
  logo_url       text,
  base_currency  char(3) not null default 'EGP' references public.currencies(code),
  timezone       text not null default 'Africa/Cairo',
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  settings       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger organizations_updated_at before update on public.organizations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  avatar_url  text,
  phone       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Memberships
-- ---------------------------------------------------------------------------
create table public.organization_members (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  role             public.app_role not null,
  status           public.member_status not null default 'active',
  job_title        text,
  department       text,
  employment_type  public.employment_type not null default 'employee',
  weekly_capacity_hours numeric(5,1) not null default 40 check (weekly_capacity_hours >= 0),
  is_available     boolean not null default true,
  client_id        uuid,  -- set for role = 'client'; FK added in migration 0002
  joined_at        timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index organization_members_user_idx on public.organization_members(user_id);
create trigger organization_members_updated_at before update on public.organization_members
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Role → permission matrix (source of truth for authorization)
-- ---------------------------------------------------------------------------
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module       text not null,
  description  text not null
);

create table public.role_permissions (
  role        public.app_role not null,
  permission  text not null references public.permissions(key) on delete cascade,
  primary key (role, permission)
);

insert into public.permissions (key, module, description) values
  ('dashboard.view',     'dashboard', 'View the agency dashboard'),
  ('clients.read',       'clients',   'View clients'),
  ('clients.write',      'clients',   'Create and edit clients'),
  ('clients.delete',     'clients',   'Delete clients'),
  ('projects.read',      'projects',  'View projects and campaigns'),
  ('projects.write',     'projects',  'Create and edit projects and campaigns'),
  ('projects.delete',    'projects',  'Delete projects and campaigns'),
  ('tasks.read',         'tasks',     'View tasks'),
  ('tasks.write',        'tasks',     'Create and edit tasks'),
  ('tasks.delete',       'tasks',     'Delete tasks'),
  ('team.read',          'team',      'View team members'),
  ('team.manage',        'team',      'Edit team member profiles and availability'),
  ('calendar.read',      'calendar',  'View the calendar'),
  ('calendar.write',     'calendar',  'Create and edit calendar events'),
  ('creative.read',      'creative',  'View content, production and media'),
  ('creative.write',     'creative',  'Manage content, production and media'),
  ('approvals.review',   'creative',  'Approve or reject deliverables'),
  ('finance.read',       'finance',   'View financial intelligence'),
  ('finance.write',      'finance',   'Record revenue, expenses and budgets'),
  ('invoices.read',      'finance',   'View invoices and payments'),
  ('invoices.write',     'finance',   'Create invoices and record payments'),
  ('integrations.manage','settings',  'Connect advertising platforms'),
  ('ai.use',             'ai',        'Use the AI assistant'),
  ('settings.manage',    'settings',  'Edit organization settings'),
  ('users.manage',       'settings',  'Invite users and assign roles'),
  ('audit.read',         'settings',  'View audit logs'),
  ('portal.access',      'portal',    'Access the client portal');

-- Owner gets everything.
insert into public.role_permissions (role, permission)
select 'owner', key from public.permissions where key <> 'portal.access';

insert into public.role_permissions (role, permission)
select r.role::public.app_role, p from (values
  ('operations_manager', array['dashboard.view','clients.read','clients.write','projects.read','projects.write','projects.delete',
     'tasks.read','tasks.write','tasks.delete','team.read','team.manage','calendar.read','calendar.write',
     'creative.read','creative.write','approvals.review','finance.read','invoices.read','ai.use','audit.read']),
  ('account_manager', array['dashboard.view','clients.read','clients.write','projects.read','projects.write',
     'tasks.read','tasks.write','team.read','calendar.read','calendar.write','creative.read','creative.write',
     'approvals.review','finance.read','invoices.read','ai.use']),
  ('creative_director', array['dashboard.view','clients.read','projects.read','projects.write','tasks.read','tasks.write',
     'tasks.delete','team.read','calendar.read','calendar.write','creative.read','creative.write','approvals.review','ai.use']),
  ('designer', array['dashboard.view','clients.read','projects.read','tasks.read','tasks.write','team.read',
     'calendar.read','creative.read','creative.write']),
  ('photographer', array['dashboard.view','clients.read','projects.read','tasks.read','tasks.write','team.read',
     'calendar.read','calendar.write','creative.read','creative.write']),
  ('finance_manager', array['dashboard.view','clients.read','projects.read','tasks.read','team.read','calendar.read',
     'finance.read','finance.write','invoices.read','invoices.write','integrations.manage','ai.use','audit.read']),
  ('client', array['portal.access'])
) as r(role, perms), unnest(r.perms) as p;

-- ---------------------------------------------------------------------------
-- Authorization helpers (SECURITY DEFINER so they can be used inside RLS
-- without recursive policy evaluation). All are STABLE and keyed on auth.uid().
-- ---------------------------------------------------------------------------
create or replace function public.current_member_role(org uuid)
returns public.app_role language sql stable security definer set search_path = public as $$
  select m.role from public.organization_members m
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
$$;

create or replace function public.is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
  )
$$;

-- Internal staff = any active member that is not an external client.
create or replace function public.is_org_staff(org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = org and m.user_id = auth.uid()
      and m.status = 'active' and m.role <> 'client'
  )
$$;

create or replace function public.has_permission(org uuid, perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.organization_members m
    join public.role_permissions rp on rp.role = m.role
    where m.organization_id = org and m.user_id = auth.uid()
      and m.status = 'active' and rp.permission = perm
  )
$$;

-- Permissions of the calling user in an organization (used by the app shell).
create or replace function public.my_permissions(org uuid)
returns setof text language sql stable security definer set search_path = public as $$
  select rp.permission
  from public.organization_members m
  join public.role_permissions rp on rp.role = m.role
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
$$;

-- Two users share at least one organization (profile visibility).
create or replace function public.shares_org_with(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members a
    join public.organization_members b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and a.status = 'active' and b.user_id = other
  )
$$;

-- ---------------------------------------------------------------------------
-- Platform settings (single row). Multi-organization sign-up is off for the
-- initial MUSE deployment: only the first organization can be self-created.
-- ---------------------------------------------------------------------------
create table public.platform_settings (
  id               boolean primary key default true check (id),
  allow_multi_org  boolean not null default false
);
insert into public.platform_settings default values;
alter table public.platform_settings enable row level security;  -- no policies: service role / SQL only

-- ---------------------------------------------------------------------------
-- Organization bootstrap: a signed-in user with no membership can create an
-- organization and becomes its owner — only the first one unless
-- platform_settings.allow_multi_org is enabled.
-- ---------------------------------------------------------------------------
create or replace function public.create_organization(
  p_name text, p_slug text, p_base_currency char(3) default 'EGP', p_tagline text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.organization_members where user_id = auth.uid()) then
    raise exception 'You already belong to an organization' using errcode = '42501';
  end if;
  if exists (select 1 from public.organizations)
     and not (select allow_multi_org from public.platform_settings) then
    raise exception 'This AgencyOS deployment already has an organization. Ask an administrator to add you.'
      using errcode = '42501';
  end if;
  insert into public.organizations (name, slug, base_currency, tagline)
  values (trim(p_name), lower(trim(p_slug)), upper(p_base_currency), p_tagline)
  returning id into v_org;
  insert into public.organization_members (organization_id, user_id, role, job_title)
  values (v_org, auth.uid(), 'owner', 'Founder');
  return v_org;
end $$;

-- Owners can never be left without an owner.
create or replace function public.protect_last_owner()
returns trigger language plpgsql as $$
begin
  if (tg_op = 'DELETE' and old.role = 'owner')
     or (tg_op = 'UPDATE' and old.role = 'owner' and (new.role <> 'owner' or new.status <> 'active')) then
    if not exists (
      select 1 from public.organization_members
      where organization_id = old.organization_id and role = 'owner' and status = 'active' and id <> old.id
    ) then
      raise exception 'An organization must keep at least one active owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger organization_members_protect_owner before update or delete on public.organization_members
  for each row execute function public.protect_last_owner();

-- ---------------------------------------------------------------------------
-- Audit log (full row diff, immutable) + activity feed (human-readable)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  actor_id         uuid references public.profiles(id) on delete set null,
  table_name       text not null,
  record_id        uuid,
  action           text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_data         jsonb,
  new_data         jsonb,
  changed_fields   text[],
  created_at       timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs(organization_id, created_at desc);
create index audit_logs_record_idx on public.audit_logs(table_name, record_id);

create table public.activities (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  actor_id         uuid references public.profiles(id) on delete set null,
  verb             text not null check (verb in ('created','updated','deleted','completed','status_changed')),
  entity_type      text not null,
  entity_id        uuid,
  entity_label     text,
  client_id        uuid,
  project_id       uuid,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index activities_org_created_idx on public.activities(organization_id, created_at desc);

-- Generic trigger. TG_ARGV[0] = entity type label, TG_ARGV[1] = column for label.
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changed text[];
  v_verb text;
  v_label_col text := coalesce(tg_argv[1], 'name');
  v_org uuid;
begin
  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from v_old -> n.key and n.key not in ('updated_at');
    if v_changed is null then return new; end if;
  end if;
  v_org := coalesce(v_row->>'organization_id',
                    case when tg_table_name = 'organizations' then v_row->>'id' end)::uuid;

  insert into public.audit_logs (organization_id, actor_id, table_name, record_id, action, old_data, new_data, changed_fields)
  values (v_org, auth.uid(), tg_table_name, (v_row->>'id')::uuid, tg_op, v_old, v_new, v_changed);

  v_verb := case tg_op when 'INSERT' then 'created' when 'DELETE' then 'deleted' else 'updated' end;
  if tg_op = 'UPDATE' and 'status' = any(v_changed) then
    v_verb := case when v_new->>'status' = 'completed' then 'completed' else 'status_changed' end;
  end if;

  -- Derived recalculations (e.g. invoice totals) stay in the audit log but are
  -- not shown in the human activity feed unless they change a status.
  if current_setting('aos.internal_recalc', true) = 'on' and v_verb = 'updated' then
    return coalesce(new, old);
  end if;

  insert into public.activities (organization_id, actor_id, verb, entity_type, entity_id, entity_label, client_id, project_id, metadata)
  values (
    v_org, auth.uid(), v_verb, coalesce(tg_argv[0], tg_table_name),
    (v_row->>'id')::uuid, v_row->>v_label_col,
    case when tg_table_name = 'clients' then (v_row->>'id')::uuid else (v_row->>'client_id')::uuid end,
    case when tg_table_name = 'projects' then (v_row->>'id')::uuid else (v_row->>'project_id')::uuid end,
    case when 'status' = any(coalesce(v_changed, '{}')) then
      jsonb_build_object('from', v_old->>'status', 'to', v_new->>'status') else '{}'::jsonb end
  );
  return coalesce(new, old);
end $$;

create trigger organization_members_audit after insert or update or delete on public.organization_members
  for each row execute function public.audit_row_change('member', 'role');
create trigger organizations_audit_settings after update on public.organizations
  for each row execute function public.audit_row_change('organization', 'name');


-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.currencies enable row level security;
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.activities enable row level security;

create policy currencies_read on public.currencies for select to authenticated using (true);
create policy permissions_read on public.permissions for select to authenticated using (true);
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);

create policy organizations_select on public.organizations for select to authenticated
  using (public.is_org_member(id));
create policy organizations_update on public.organizations for update to authenticated
  using (public.has_permission(id, 'settings.manage'))
  with check (public.has_permission(id, 'settings.manage'));
-- Inserts happen only through create_organization(); deletes are not permitted.

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_org_with(id));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy members_select on public.organization_members for select to authenticated
  using (user_id = auth.uid() or public.is_org_staff(organization_id));
create policy members_insert on public.organization_members for insert to authenticated
  with check (public.has_permission(organization_id, 'users.manage'));
create policy members_update on public.organization_members for update to authenticated
  using (public.has_permission(organization_id, 'users.manage') or public.has_permission(organization_id, 'team.manage'))
  with check (public.has_permission(organization_id, 'users.manage') or public.has_permission(organization_id, 'team.manage'));
create policy members_delete on public.organization_members for delete to authenticated
  using (public.has_permission(organization_id, 'users.manage'));

-- Only users.manage may change role/status; team.manage may edit profile fields.
create or replace function public.guard_member_role_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and (new.role is distinct from old.role or new.status is distinct from old.status or new.client_id is distinct from old.client_id)
     and not public.has_permission(old.organization_id, 'users.manage') then
    raise exception 'Only users with users.manage can change roles or status' using errcode = '42501';
  end if;
  if auth.uid() is not null and new.role = 'owner' and old.role <> 'owner'
     and public.current_member_role(old.organization_id) <> 'owner' then
    raise exception 'Only an owner can grant the owner role' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger organization_members_guard before update on public.organization_members
  for each row execute function public.guard_member_role_change();

create policy audit_select on public.audit_logs for select to authenticated
  using (public.has_permission(organization_id, 'audit.read'));
-- No insert/update/delete policies: audit rows are written only by triggers.

create policy activities_select on public.activities for select to authenticated
  using (public.is_org_staff(organization_id));

grant execute on function public.create_organization(text, text, char, text) to authenticated;
grant execute on function public.my_permissions(uuid) to authenticated;
grant execute on function public.has_permission(uuid, text) to authenticated;
