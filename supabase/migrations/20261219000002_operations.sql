-- =============================================================================
-- AgencyOS — Migration 0002: Operations core
-- Clients (CRM), projects & campaigns, tasks, calendar events.
-- =============================================================================

create type public.client_status as enum ('lead', 'onboarding', 'active', 'paused', 'churned', 'archived');
create type public.project_kind as enum ('project', 'campaign');
create type public.project_type as enum (
  'social_media_campaign', 'branding', 'photography', 'videography',
  'digital_advertising', 'marketing_strategy', 'graphic_design', 'other'
);
create type public.project_status as enum ('planning', 'active', 'on_hold', 'completed', 'cancelled');
create type public.priority_level as enum ('low', 'medium', 'high', 'urgent');
create type public.task_status as enum ('todo', 'in_progress', 'in_review', 'completed', 'blocked');
create type public.event_type as enum (
  'meeting', 'deadline', 'campaign_launch', 'photo_session', 'video_production',
  'content_publishing', 'client_approval', 'other'
);

-- ---------------------------------------------------------------------------
-- Clients
-- ---------------------------------------------------------------------------
create table public.clients (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  name                  text not null check (length(trim(name)) between 1 and 160),
  logo_url              text,
  industry              text,
  primary_contact_name  text,
  email                 text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone                 text,
  address               text,
  website               text,
  social_accounts       jsonb not null default '{}'::jsonb,
  account_manager_id    uuid references public.profiles(id) on delete set null,
  services              text[] not null default '{}',
  contract_type         text,
  contract_value        numeric(14,2) check (contract_value is null or contract_value >= 0),
  contract_currency     char(3) references public.currencies(code),
  contract_start_date   date,
  contract_end_date     date,
  start_date            date,
  status                public.client_status not null default 'active',
  notes                 text,
  created_by            uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (contract_end_date is null or contract_start_date is null or contract_end_date >= contract_start_date)
);
create index clients_org_status_idx on public.clients(organization_id, status);
create index clients_org_name_idx on public.clients(organization_id, lower(name));
create index clients_account_manager_idx on public.clients(account_manager_id);
create trigger clients_updated_at before update on public.clients
  for each row execute function public.set_updated_at();
create trigger clients_audit after insert or update or delete on public.clients
  for each row execute function public.audit_row_change('client', 'name');

alter table public.organization_members
  add constraint organization_members_client_fk foreign key (client_id) references public.clients(id) on delete set null,
  add constraint organization_members_client_role_chk check ((role = 'client') = (client_id is not null));

-- ---------------------------------------------------------------------------
-- Projects & campaigns
-- ---------------------------------------------------------------------------
create table public.projects (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete restrict,
  kind             public.project_kind not null default 'project',
  name             text not null check (length(trim(name)) between 1 and 160),
  description      text,
  type             public.project_type not null default 'other',
  custom_type      text,
  start_date       date,
  end_date         date,
  status           public.project_status not null default 'planning',
  priority         public.priority_level not null default 'medium',
  budget           numeric(14,2) check (budget is null or budget >= 0),
  currency         char(3) not null default 'EGP' references public.currencies(code),
  owner_id         uuid references public.profiles(id) on delete set null,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index projects_org_status_idx on public.projects(organization_id, status);
create index projects_client_idx on public.projects(client_id);
create index projects_org_end_idx on public.projects(organization_id, end_date);
create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();
create trigger projects_audit after insert or update or delete on public.projects
  for each row execute function public.audit_row_change('project', 'name');

create table public.project_members (
  project_id       uuid not null references public.projects(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  role             text,
  created_at       timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members(user_id);

-- Keep denormalized organization_id consistent with the parent row.
create or replace function public.enforce_same_org()
returns trigger language plpgsql as $$
declare
  v_parent_org uuid;
begin
  -- TG_ARGV[0] = parent table, TG_ARGV[1] = FK column on NEW
  execute format('select organization_id from public.%I where id = $1', tg_argv[0])
    into v_parent_org using (to_jsonb(new)->>tg_argv[1])::uuid;
  if (to_jsonb(new)->>tg_argv[1]) is not null and v_parent_org is distinct from new.organization_id then
    raise exception '% does not belong to this organization', tg_argv[0] using errcode = '23503';
  end if;
  return new;
end $$;

create trigger projects_same_org before insert or update of client_id, organization_id on public.projects
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger project_members_same_org before insert or update on public.project_members
  for each row execute function public.enforce_same_org('projects', 'project_id');

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------
create table public.tasks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  project_id       uuid references public.projects(id) on delete cascade,
  client_id        uuid references public.clients(id) on delete set null,
  title            text not null check (length(trim(title)) between 1 and 240),
  description      text,
  status           public.task_status not null default 'todo',
  priority         public.priority_level not null default 'medium',
  assignee_id      uuid references public.profiles(id) on delete set null,
  start_date       date,
  due_date         date,
  estimated_hours  numeric(6,1) check (estimated_hours is null or estimated_hours >= 0),
  position         double precision not null default 0,
  completed_at     timestamptz,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index tasks_org_status_idx on public.tasks(organization_id, status);
create index tasks_org_due_idx on public.tasks(organization_id, due_date);
create index tasks_assignee_idx on public.tasks(assignee_id, status);
create index tasks_project_idx on public.tasks(project_id);

create or replace function public.tasks_before_write()
returns trigger language plpgsql as $$
declare
  v_client uuid;
begin
  -- Inherit the client from the project when linked to one.
  if new.project_id is not null then
    select client_id into v_client from public.projects where id = new.project_id;
    new.client_id := v_client;
  end if;
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end $$;
create trigger tasks_before_write before insert or update on public.tasks
  for each row execute function public.tasks_before_write();
create trigger tasks_same_org_project before insert or update of project_id, organization_id on public.tasks
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger tasks_same_org_client before insert or update of client_id, organization_id on public.tasks
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger tasks_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();
create trigger tasks_audit after insert or update or delete on public.tasks
  for each row execute function public.audit_row_change('task', 'title');

-- ---------------------------------------------------------------------------
-- Calendar events
-- ---------------------------------------------------------------------------
create table public.calendar_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  title            text not null check (length(trim(title)) between 1 and 200),
  type             public.event_type not null default 'meeting',
  description      text,
  location         text,
  starts_at        timestamptz not null,
  ends_at          timestamptz,
  all_day          boolean not null default false,
  client_id        uuid references public.clients(id) on delete set null,
  project_id       uuid references public.projects(id) on delete cascade,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);
create index calendar_events_org_start_idx on public.calendar_events(organization_id, starts_at);

create table public.calendar_event_attendees (
  event_id         uuid not null references public.calendar_events(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  primary key (event_id, user_id)
);

create trigger calendar_events_same_org_client before insert or update of client_id, organization_id on public.calendar_events
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger calendar_events_same_org_project before insert or update of project_id, organization_id on public.calendar_events
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger calendar_event_attendees_same_org before insert or update on public.calendar_event_attendees
  for each row execute function public.enforce_same_org('calendar_events', 'event_id');
create trigger calendar_events_updated_at before update on public.calendar_events
  for each row execute function public.set_updated_at();
create trigger calendar_events_audit after insert or update or delete on public.calendar_events
  for each row execute function public.audit_row_change('event', 'title');

-- ---------------------------------------------------------------------------
-- Row Level Security
-- Staff access is permission-based. External clients (role = 'client') are
-- handled by the client portal in a later phase and see nothing here yet.
-- ---------------------------------------------------------------------------
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.tasks enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_event_attendees enable row level security;

-- clients
create policy clients_select on public.clients for select to authenticated
  using (public.has_permission(organization_id, 'clients.read'));
create policy clients_insert on public.clients for insert to authenticated
  with check (public.has_permission(organization_id, 'clients.write'));
create policy clients_update on public.clients for update to authenticated
  using (public.has_permission(organization_id, 'clients.write'))
  with check (public.has_permission(organization_id, 'clients.write'));
create policy clients_delete on public.clients for delete to authenticated
  using (public.has_permission(organization_id, 'clients.delete'));

-- projects
create policy projects_select on public.projects for select to authenticated
  using (public.has_permission(organization_id, 'projects.read'));
create policy projects_insert on public.projects for insert to authenticated
  with check (public.has_permission(organization_id, 'projects.write'));
create policy projects_update on public.projects for update to authenticated
  using (public.has_permission(organization_id, 'projects.write'))
  with check (public.has_permission(organization_id, 'projects.write'));
create policy projects_delete on public.projects for delete to authenticated
  using (public.has_permission(organization_id, 'projects.delete'));

create policy project_members_select on public.project_members for select to authenticated
  using (public.has_permission(organization_id, 'projects.read'));
create policy project_members_write on public.project_members for all to authenticated
  using (public.has_permission(organization_id, 'projects.write'))
  with check (public.has_permission(organization_id, 'projects.write'));

-- tasks
create policy tasks_select on public.tasks for select to authenticated
  using (public.has_permission(organization_id, 'tasks.read'));
create policy tasks_insert on public.tasks for insert to authenticated
  with check (public.has_permission(organization_id, 'tasks.write'));
create policy tasks_update on public.tasks for update to authenticated
  using (public.has_permission(organization_id, 'tasks.write'))
  with check (public.has_permission(organization_id, 'tasks.write'));
create policy tasks_delete on public.tasks for delete to authenticated
  using (public.has_permission(organization_id, 'tasks.delete'));

-- calendar
create policy calendar_select on public.calendar_events for select to authenticated
  using (public.has_permission(organization_id, 'calendar.read'));
create policy calendar_insert on public.calendar_events for insert to authenticated
  with check (public.has_permission(organization_id, 'calendar.write'));
create policy calendar_update on public.calendar_events for update to authenticated
  using (public.has_permission(organization_id, 'calendar.write'))
  with check (public.has_permission(organization_id, 'calendar.write'));
create policy calendar_delete on public.calendar_events for delete to authenticated
  using (public.has_permission(organization_id, 'calendar.write'));

create policy attendees_select on public.calendar_event_attendees for select to authenticated
  using (public.has_permission(organization_id, 'calendar.read'));
create policy attendees_write on public.calendar_event_attendees for all to authenticated
  using (public.has_permission(organization_id, 'calendar.write'))
  with check (public.has_permission(organization_id, 'calendar.write'));
