-- =============================================================================
-- AgencyOS — Migration 0004: Dashboard aggregates
-- Aggregation runs in SQL with SECURITY INVOKER, so every figure respects the
-- caller's RLS permissions. Monetary values are returned as TEXT to preserve
-- NUMERIC precision end-to-end (JSON numbers are IEEE floats).
-- =============================================================================

alter table public.projects add column completed_at timestamptz;

create or replace function public.projects_track_completion()
returns trigger language plpgsql as $$
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end $$;
create trigger projects_track_completion before insert or update of status on public.projects
  for each row execute function public.projects_track_completion();

create or replace function public.dashboard_summary(p_org uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  v_today date := (now() at time zone coalesce((select timezone from public.organizations where id = p_org), 'UTC'))::date;
  v_result jsonb;
begin
  if not public.is_org_staff(p_org) then
    raise exception 'Not a member of this organization' using errcode = '42501';
  end if;
  if p_to < p_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'today', v_today,
    'base_currency', (select base_currency from public.organizations where id = p_org),
    'clients', jsonb_build_object(
      'active',     (select count(*) from public.clients where organization_id = p_org and status = 'active'),
      'total',      (select count(*) from public.clients where organization_id = p_org and status <> 'archived'),
      'new_in_range', (select count(*) from public.clients where organization_id = p_org and created_at::date between p_from and p_to)
    ),
    'projects', jsonb_build_object(
      'active',     (select count(*) from public.projects where organization_id = p_org and status = 'active'),
      'planning',   (select count(*) from public.projects where organization_id = p_org and status = 'planning'),
      'completed_in_range', (select count(*) from public.projects where organization_id = p_org and status = 'completed'
                               and completed_at::date between p_from and p_to),
      'completed_total', (select count(*) from public.projects where organization_id = p_org and status = 'completed')
    ),
    'tasks', jsonb_build_object(
      'pending',    (select count(*) from public.tasks where organization_id = p_org and status <> 'completed'),
      'overdue',    (select count(*) from public.tasks where organization_id = p_org and status <> 'completed' and due_date < v_today),
      'blocked',    (select count(*) from public.tasks where organization_id = p_org and status = 'blocked'),
      'completed_in_range', (select count(*) from public.tasks where organization_id = p_org and status = 'completed'
                               and completed_at::date between p_from and p_to)
    ),
    -- MUSE agency billing (NOT campaign advertising revenue). Converted to base
    -- currency using rates frozen on each document.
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
        join public.clients c on c.id = pr.client_id
        where pr.organization_id = p_org and pr.status in ('planning', 'active', 'on_hold') and pr.end_date between v_today and v_today + 14
        order by 1 limit 50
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
                                  'ends_at', ev.ends_at, 'location', ev.location, 'client', c.name) e
        from public.calendar_events ev
        left join public.clients c on c.id = ev.client_id
        where ev.organization_id = p_org and ev.starts_at >= now() and ev.starts_at < now() + interval '14 days'
          and ev.type in ('meeting', 'client_approval', 'photo_session', 'video_production')
        order by ev.starts_at limit 6
      ) x
    )
  ) into v_result;
  return v_result;
end $$;

grant execute on function public.dashboard_summary(uuid, date, date) to authenticated;
