-- =============================================================================
-- AgencyOS — Migration 0005: Security hardening (Phase 1 QA)
-- Each block fixes an issue reproduced during QA; see supabase/tests.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- [QA-1] Profile email was user-editable. Since administrators look up existing
-- users by email when adding members, a user could set their profile email to
-- someone else's and be granted that person's invitation. The email is now
-- owned by auth.users and kept in sync by triggers.
-- ---------------------------------------------------------------------------
create or replace function public.profiles_protect_email()
returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email and current_setting('aos.syncing_email', true) is distinct from 'on' then
    new.email := old.email;
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id is immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_protect_email before update on public.profiles
  for each row execute function public.profiles_protect_email();

create or replace function public.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    perform set_config('aos.syncing_email', 'on', true);
    update public.profiles set email = coalesce(new.email, '') where id = new.id;
    perform set_config('aos.syncing_email', 'off', true);
  end if;
  return new;
end $$;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- [QA-2] CRITICAL privilege escalation. A member with team.manage could change
-- organization_members.user_id and reassign the owner's membership to another
-- account. Identity columns of a membership are now immutable, and the
-- owner-grant guard also runs on INSERT.
-- ---------------------------------------------------------------------------
create or replace function public.guard_member_role_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.organization_id is distinct from old.organization_id then
      raise exception 'Membership user and organization cannot be changed' using errcode = '42501';
    end if;
    if auth.uid() is not null
       and (new.role is distinct from old.role or new.status is distinct from old.status or new.client_id is distinct from old.client_id)
       and not public.has_permission(old.organization_id, 'users.manage') then
      raise exception 'Only users with users.manage can change roles or status' using errcode = '42501';
    end if;
    if auth.uid() is not null and old.role = 'owner' and new.role is distinct from old.role
       and public.current_member_role(old.organization_id) is distinct from 'owner' then
      raise exception 'Only an owner can change another owner' using errcode = '42501';
    end if;
  end if;
  if auth.uid() is not null and new.role = 'owner'
     and current_setting('aos.bootstrapping_org', true) is distinct from 'on'
     and (tg_op = 'INSERT' or old.role is distinct from 'owner')
     and public.current_member_role(new.organization_id) is distinct from 'owner' then
    raise exception 'Only an owner can grant the owner role' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger organization_members_guard on public.organization_members;
create trigger organization_members_guard before insert or update on public.organization_members
  for each row execute function public.guard_member_role_change();

-- create_organization() inserts the founding owner; mark that context so the
-- owner-grant guard can distinguish it from a non-owner granting ownership.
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
  if not exists (select 1 from public.currencies where code = upper(p_base_currency) and is_active) then
    raise exception 'Unsupported currency' using errcode = '22023';
  end if;
  insert into public.organizations (name, slug, base_currency, tagline)
  values (trim(p_name), lower(trim(p_slug)), upper(p_base_currency), p_tagline)
  returning id into v_org;
  perform set_config('aos.bootstrapping_org', 'on', true);
  insert into public.organization_members (organization_id, user_id, role, job_title)
  values (v_org, auth.uid(), 'owner', 'Founder');
  perform set_config('aos.bootstrapping_org', 'off', true);
  return v_org;
end $$;
revoke execute on function public.create_organization(text, text, char, text) from public, anon;
grant execute on function public.create_organization(text, text, char, text) to authenticated;

-- Removing an owner also requires being an owner (RLS only checks users.manage).
create or replace function public.guard_member_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.role = 'owner'
     and public.current_member_role(old.organization_id) is distinct from 'owner' then
    raise exception 'Only an owner can remove an owner' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger organization_members_guard_delete before delete on public.organization_members
  for each row execute function public.guard_member_delete();

-- [QA-3] A portal user's client_id was not checked against the organization.
create trigger organization_members_same_org_client before insert or update of client_id, organization_id on public.organization_members
  for each row execute function public.enforce_same_org('clients', 'client_id');

-- ---------------------------------------------------------------------------
-- [QA-4] organization_id must never change on organization-owned rows (moving
-- a record between tenants would bypass the audit trail's tenant scoping).
-- ---------------------------------------------------------------------------
create or replace function public.prevent_org_change()
returns trigger language plpgsql as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'Records cannot be moved between organizations' using errcode = '42501';
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['clients','projects','project_members','tasks','calendar_events','calendar_event_attendees',
                           'invoices','invoice_items','payments','audit_logs','activities'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public.prevent_org_change()',
                   t || '_prevent_org_change', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- [QA-5] Activity feed leaked entries (e.g. invoice numbers and payment events)
-- to roles without access to the underlying module. Each activity now carries
-- the permission required to see it.
-- ---------------------------------------------------------------------------
alter table public.activities add column required_permission text;
update public.activities set required_permission = case entity_type
  when 'client' then 'clients.read' when 'project' then 'projects.read' when 'task' then 'tasks.read'
  when 'event' then 'calendar.read' when 'invoice' then 'invoices.read' when 'payment' then 'invoices.read'
  when 'member' then 'team.read' when 'organization' then 'settings.manage' else 'audit.read' end;
alter table public.activities alter column required_permission set not null;

create or replace function public.activities_set_permission()
returns trigger language plpgsql as $$
begin
  new.required_permission := case new.entity_type
    when 'client' then 'clients.read' when 'project' then 'projects.read' when 'task' then 'tasks.read'
    when 'event' then 'calendar.read' when 'invoice' then 'invoices.read' when 'payment' then 'invoices.read'
    when 'member' then 'team.read' when 'organization' then 'settings.manage' else 'audit.read' end;
  return new;
end $$;
create trigger activities_set_permission before insert on public.activities
  for each row execute function public.activities_set_permission();

drop policy activities_select on public.activities;
create policy activities_select on public.activities for select to authenticated
  using (public.is_org_staff(organization_id) and public.has_permission(organization_id, required_permission));

-- ---------------------------------------------------------------------------
-- [QA-6] Invoices could be INSERTed with forged totals, amount_paid or a paid
-- status. New invoices always start as drafts with zero derived totals.
-- ---------------------------------------------------------------------------
create or replace function public.invoices_before_insert()
returns trigger language plpgsql as $$
begin
  new.status := 'draft';
  new.subtotal := 0; new.tax_total := 0; new.total := 0; new.amount_paid := 0;
  new.sent_at := null; new.cancelled_at := null; new.cancel_reason := null;
  return new;
end $$;
create trigger invoices_before_insert before insert on public.invoices
  for each row execute function public.invoices_before_insert();

-- Payments cannot be created already voided; voiding requires a reason.
create or replace function public.payments_insert_defaults()
returns trigger language plpgsql as $$
begin
  new.voided_at := null; new.void_reason := null;
  return new;
end $$;
create trigger payments_insert_defaults before insert on public.payments
  for each row execute function public.payments_insert_defaults();

-- Only valid manual status transitions on issued invoices (sent ↔ overdue is derived).
create or replace function public.invoices_status_transition()
returns trigger language plpgsql as $$
begin
  if current_setting('aos.internal_recalc', true) = 'on' or new.status = old.status then
    return new;
  end if;
  if not ((old.status = 'draft' and new.status in ('sent', 'cancelled'))
       or (old.status in ('sent', 'overdue', 'partially_paid') and new.status = 'cancelled')) then
    raise exception 'Invalid invoice status change: % → %', old.status, new.status using errcode = '55000';
  end if;
  return new;
end $$;
create trigger invoices_status_transition before update of status on public.invoices
  for each row execute function public.invoices_status_transition();

-- ---------------------------------------------------------------------------
-- [QA-7] Internal functions were callable through the API (PostgREST exposes
-- every function in `public`). Revoke them from client roles.
-- ---------------------------------------------------------------------------
revoke execute on function public.recalculate_invoice(uuid) from public, anon, authenticated;
revoke execute on function public.audit_row_change() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;
revoke execute on function public.create_organization(text, text, char, text) from public, anon;
revoke execute on function public.dashboard_summary(uuid, date, date) from public, anon;
revoke execute on function public.refresh_overdue_invoices(uuid) from public, anon;

-- [QA-8] refresh_overdue_invoices required only staff membership; require invoices.read.
create or replace function public.refresh_overdue_invoices(org uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
  v_today date := (now() at time zone coalesce((select timezone from public.organizations where id = org), 'UTC'))::date;
begin
  if not public.has_permission(org, 'invoices.read') and auth.role() is distinct from 'service_role' then
    return 0;
  end if;
  perform set_config('aos.internal_recalc', 'on', true);
  update public.invoices set status = 'overdue'
  where organization_id = org and status = 'sent' and due_date < v_today;
  get diagnostics v_count = row_count;
  perform set_config('aos.internal_recalc', 'off', true);
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- [QA-9] Onboarding: tell the UI whether this user may create an organization,
-- instead of letting them fill a form that will be refused.
-- ---------------------------------------------------------------------------
create or replace function public.onboarding_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'has_membership', exists (select 1 from public.organization_members where user_id = auth.uid()),
    'suspended', exists (select 1 from public.organization_members where user_id = auth.uid() and status = 'suspended'),
    'can_create', auth.uid() is not null
      and not exists (select 1 from public.organization_members where user_id = auth.uid())
      and (not exists (select 1 from public.organizations) or (select allow_multi_org from public.platform_settings))
  )
$$;
revoke execute on function public.onboarding_status() from public, anon;
grant execute on function public.onboarding_status() to authenticated;

-- ---------------------------------------------------------------------------
-- [QA-10] Dashboard date filters compared UTC timestamps with org-local dates.
-- All "in range" checks now use the organization's time zone.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_summary(p_org uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  v_tz text := coalesce((select timezone from public.organizations where id = p_org), 'UTC');
  v_today date := (now() at time zone v_tz)::date;
  v_result jsonb;
begin
  if not public.is_org_staff(p_org) then
    raise exception 'Not a member of this organization' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 1830 then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'today', v_today,
    'timezone', v_tz,
    'base_currency', (select base_currency from public.organizations where id = p_org),
    'clients', jsonb_build_object(
      'active',     (select count(*) from public.clients where organization_id = p_org and status = 'active'),
      'total',      (select count(*) from public.clients where organization_id = p_org and status <> 'archived'),
      'new_in_range', (select count(*) from public.clients where organization_id = p_org
                         and (created_at at time zone v_tz)::date between p_from and p_to)
    ),
    'projects', jsonb_build_object(
      'active',     (select count(*) from public.projects where organization_id = p_org and status = 'active'),
      'planning',   (select count(*) from public.projects where organization_id = p_org and status = 'planning'),
      'completed_in_range', (select count(*) from public.projects where organization_id = p_org and status = 'completed'
                               and (completed_at at time zone v_tz)::date between p_from and p_to),
      'completed_total', (select count(*) from public.projects where organization_id = p_org and status = 'completed')
    ),
    'tasks', jsonb_build_object(
      'pending',    (select count(*) from public.tasks where organization_id = p_org and status <> 'completed'),
      'overdue',    (select count(*) from public.tasks where organization_id = p_org and status <> 'completed' and due_date < v_today),
      'blocked',    (select count(*) from public.tasks where organization_id = p_org and status = 'blocked'),
      'completed_in_range', (select count(*) from public.tasks where organization_id = p_org and status = 'completed'
                               and (completed_at at time zone v_tz)::date between p_from and p_to)
    ),
    'billing', jsonb_build_object(
      'collected_in_range', (select coalesce(sum(amount_base), 0)::text from public.payments
                              where organization_id = p_org and voided_at is null and paid_at between p_from and p_to),
      'invoiced_in_range',  (select coalesce(sum(total_base), 0)::text from public.invoices
                              where organization_id = p_org and status not in ('draft', 'cancelled') and issue_date between p_from and p_to),
      'outstanding',        (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from public.invoices
                              where organization_id = p_org and status in ('sent', 'partially_paid', 'overdue')),
      'overdue',            (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from public.invoices
                              where organization_id = p_org and status in ('sent', 'partially_paid', 'overdue') and due_date < v_today),
      'outstanding_count',  (select count(*) from public.invoices
                              where organization_id = p_org and status in ('sent', 'partially_paid', 'overdue')),
      'monthly', (
        select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'collected', coalesce(c.total, 0)::text) order by m), '[]'::jsonb)
        from generate_series(date_trunc('month', p_to::timestamp) - interval '5 months', date_trunc('month', p_to::timestamp), interval '1 month') m
        left join lateral (
          select sum(amount_base) total from public.payments
          where organization_id = p_org and voided_at is null and date_trunc('month', paid_at::timestamp) = m
        ) c on true
      )
    ),
    'deadlines', (
      select coalesce(jsonb_agg(d order by d->>'date', d->>'title'), '[]'::jsonb) from (
        select jsonb_build_object('kind', 'task', 'id', t.id, 'title', t.title, 'date', t.due_date,
                                  'status', t.status, 'priority', t.priority, 'client', c.name, 'assignee', p.full_name) d
        from public.tasks t
        left join public.clients c on c.id = t.client_id
        left join public.profiles p on p.id = t.assignee_id
        where t.organization_id = p_org and t.status <> 'completed' and t.due_date between v_today and v_today + 14
        union all
        select jsonb_build_object('kind', 'project', 'id', pr.id, 'title', pr.name, 'date', pr.end_date,
                                  'status', pr.status, 'priority', pr.priority, 'client', c.name, 'assignee', null)
        from public.projects pr
        left join public.clients c on c.id = pr.client_id
        where pr.organization_id = p_org and pr.status in ('planning', 'active', 'on_hold') and pr.end_date between v_today and v_today + 14
        limit 50
      ) x
    ),
    'workload', (
      select coalesce(jsonb_agg(w order by (w->>'open')::int desc, w->>'name'), '[]'::jsonb) from (
        select jsonb_build_object(
          'user_id', m.user_id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'avatar_url', p.avatar_url,
          'job_title', m.job_title, 'available', m.is_available,
          'capacity_hours', m.weekly_capacity_hours::text,
          'open', count(t.id) filter (where t.status <> 'completed'),
          'in_progress', count(t.id) filter (where t.status = 'in_progress'),
          'overdue', count(t.id) filter (where t.status <> 'completed' and t.due_date < v_today),
          'estimated_hours', coalesce(sum(t.estimated_hours) filter (where t.status <> 'completed'), 0)::text
        ) w
        from public.organization_members m
        join public.profiles p on p.id = m.user_id
        left join public.tasks t on t.assignee_id = m.user_id and t.organization_id = p_org
        where m.organization_id = p_org and m.status = 'active' and m.role <> 'client'
        group by m.user_id, p.full_name, p.email, p.avatar_url, m.job_title, m.is_available, m.weekly_capacity_hours
      ) x
    ),
    'meetings', (
      select coalesce(jsonb_agg(e order by e->>'starts_at'), '[]'::jsonb) from (
        select jsonb_build_object('id', ev.id, 'title', ev.title, 'type', ev.type, 'starts_at', ev.starts_at,
                                  'ends_at', ev.ends_at, 'all_day', ev.all_day, 'location', ev.location, 'client', c.name) e
        from public.calendar_events ev
        left join public.clients c on c.id = ev.client_id
        where ev.organization_id = p_org
          and coalesce(ev.ends_at, ev.starts_at) >= now() and ev.starts_at < now() + interval '14 days'
          and ev.type in ('meeting', 'client_approval', 'photo_session', 'video_production')
        order by ev.starts_at limit 6
      ) x
    )
  ) into v_result;
  return v_result;
end $$;
revoke execute on function public.dashboard_summary(uuid, date, date) from public, anon;
grant execute on function public.dashboard_summary(uuid, date, date) to authenticated;

-- recalculate_invoice() is no longer callable by API roles, so the triggers
-- that invoke it run as the function owner. They only recompute derived values.
alter function public.invoice_items_after_change() security definer set search_path = public;
alter function public.payments_after_change() security definer set search_path = public;
alter function public.invoices_after_status() security definer set search_path = public;
