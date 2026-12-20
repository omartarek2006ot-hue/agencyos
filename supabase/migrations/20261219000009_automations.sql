-- =============================================================================
-- Phase 5: Automations
--   * Advertising integrations (Meta, Google Ads, TikTok): connections, accounts,
--     external campaigns, manual campaign mapping, sync runs with retries and logs.
--     OAuth tokens live in ad_platform_tokens, encrypted by the server
--     (AES-256-GCM) and readable only with the service role.
--   * Manual imports (CSV / Excel) recorded as import batches.
--   * Attribution: conversion events with touchpoints, attribution settings and
--     first / last / position-based models computed in NUMERIC.
--   * Financial alerts (rules + detected alerts) and in-app notifications.
--   * Saved forecasts (snapshots of projected monthly values).
-- =============================================================================

create type public.integration_status as enum ('connected', 'expired', 'revoked', 'error', 'disconnected');
create type public.sync_kind as enum ('accounts', 'campaigns', 'performance');
create type public.sync_trigger as enum ('manual', 'schedule', 'retry', 'backfill');
create type public.sync_status as enum ('running', 'succeeded', 'partial', 'failed', 'skipped');
create type public.import_kind as enum ('sales', 'expenses', 'ad_performance', 'conversions');
create type public.attribution_model as enum ('first_touch', 'last_touch', 'position_based');
create type public.touch_interaction as enum ('click', 'view');
create type public.alert_kind as enum (
  'budget_warning', 'budget_overrun', 'low_roas', 'negative_profit', 'overdue_invoice',
  'unverified_revenue', 'platform_overclaim', 'sync_failure', 'token_expiring'
);
create type public.alert_severity as enum ('info', 'warning', 'critical');
create type public.alert_status as enum ('open', 'acknowledged', 'resolved');
create type public.notification_kind as enum (
  'task_assigned', 'task_due', 'approval_requested', 'approval_decided',
  'invoice_overdue', 'payment_received', 'financial_alert', 'integration'
);
create type public.forecast_method as enum ('linear_trend', 'average');

-- Members of an organization holding a permission (internal helper).
create or replace function public.members_with_permission(p_org uuid, p_perm text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.user_id from public.organization_members m
  join public.role_permissions rp on rp.role = m.role
  where m.organization_id = p_org and m.status = 'active' and rp.permission = p_perm
$$;

-- =============================================================================
-- 1. Advertising integrations
-- =============================================================================
create table public.ad_platform_connections (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations(id) on delete cascade,
  platform            public.ad_platform not null check (platform in ('meta', 'google', 'tiktok')),
  status              public.integration_status not null default 'connected',
  external_user_id    text not null check (length(external_user_id) between 1 and 200),
  external_user_name  text check (external_user_name is null or length(external_user_name) <= 200),
  scopes              text[] not null default '{}',
  token_expires_at    timestamptz,
  last_error          text check (last_error is null or length(last_error) <= 1000),
  last_error_at       timestamptz,
  last_checked_at     timestamptz,
  connected_by        uuid references public.profiles(id) on delete set null,
  connected_at        timestamptz not null default now(),
  disconnected_at     timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organization_id, platform, external_user_id)
);
create trigger ad_platform_connections_updated_at before update on public.ad_platform_connections
  for each row execute function public.set_updated_at();
create trigger ad_platform_connections_org_immutable before update on public.ad_platform_connections
  for each row execute function public.prevent_org_change();
create trigger ad_platform_connections_audit after insert or update or delete on public.ad_platform_connections
  for each row execute function public.audit_row_change('integration', 'platform');

-- Encrypted OAuth tokens. No policies: only the service role can read or write.
-- token_enc holds the encrypted token set (access token, refresh token, expiry).
create table public.ad_platform_tokens (
  connection_id      uuid primary key references public.ad_platform_connections(id) on delete cascade,
  organization_id    uuid not null references public.organizations(id) on delete cascade,
  token_enc          text not null,
  key_version        smallint not null default 1,
  updated_at         timestamptz not null default now()
);

-- One-time OAuth state values (hashed). Service role only.
create table public.ad_oauth_states (
  state_hash       text primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  platform         public.ad_platform not null,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '10 minutes'
);

create table public.ad_accounts (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  connection_id         uuid not null references public.ad_platform_connections(id) on delete cascade,
  platform              public.ad_platform not null,
  external_account_id   text not null check (length(external_account_id) between 1 and 120),
  name                  text not null check (length(name) between 1 and 300),
  currency              text check (currency is null or currency ~ '^[A-Z]{3}$'),
  time_zone             text check (time_zone is null or length(time_zone) <= 64),
  account_status        text check (account_status is null or length(account_status) <= 60),
  -- Google Ads: the manager account to send as login-customer-id, when access is through one.
  parent_account_id     text check (parent_account_id is null or length(parent_account_id) <= 120),
  is_selected           boolean not null default false,
  client_id             uuid references public.clients(id) on delete set null,
  last_synced_at        timestamptz,
  last_sync_status      public.sync_status,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- The same external account reached through two logins is stored once.
  unique (organization_id, platform, external_account_id)
);
create index ad_accounts_connection_idx on public.ad_accounts(connection_id);
create trigger ad_accounts_updated_at before update on public.ad_accounts
  for each row execute function public.set_updated_at();
create trigger ad_accounts_org_immutable before update on public.ad_accounts
  for each row execute function public.prevent_org_change();

create or replace function public.ad_accounts_before()
returns trigger language plpgsql set search_path = public as $$
declare v_org uuid; v_platform public.ad_platform;
begin
  select organization_id, platform into v_org, v_platform from public.ad_platform_connections where id = new.connection_id;
  if v_org is null or v_org <> new.organization_id or v_platform <> new.platform then
    raise exception 'The account must belong to a connection of the same organization and platform' using errcode = '22023';
  end if;
  if new.client_id is not null and not exists (
    select 1 from public.clients where id = new.client_id and organization_id = new.organization_id
  ) then
    raise exception 'client does not belong to this organization' using errcode = '23503';
  end if;
  if tg_op = 'UPDATE' and new.client_id is distinct from old.client_id and new.client_id is not null and exists (
    select 1 from public.ad_campaign_mappings m join public.ad_external_campaigns e on e.id = m.external_campaign_id
    join public.projects p on p.id = m.campaign_id
    where e.account_id = new.id and p.client_id <> new.client_id
  ) then
    raise exception 'Some campaigns of this account are mapped to another client. Remove those mappings first.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger ad_accounts_before before insert or update on public.ad_accounts
  for each row execute function public.ad_accounts_before();
create trigger ad_accounts_audit after update of is_selected, client_id on public.ad_accounts
  for each row execute function public.audit_row_change('ad_account', 'name');

create table public.ad_external_campaigns (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  account_id            uuid not null references public.ad_accounts(id) on delete cascade,
  platform              public.ad_platform not null,
  external_campaign_id  text not null check (length(external_campaign_id) between 1 and 120),
  name                  text not null check (length(name) between 1 and 400),
  status                text check (status is null or length(status) <= 60),
  objective             text check (objective is null or length(objective) <= 80),
  first_seen_at         timestamptz not null default now(),
  last_seen_at          timestamptz not null default now(),
  unique (account_id, external_campaign_id)
);
create index ad_external_campaigns_org_idx on public.ad_external_campaigns(organization_id, platform);

-- Manual mapping: one internal campaign to many external campaigns. An external
-- campaign maps to at most one internal campaign, so its data is never counted twice.
create table public.ad_campaign_mappings (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  external_campaign_id  uuid not null unique references public.ad_external_campaigns(id) on delete cascade,
  campaign_id           uuid not null references public.projects(id) on delete cascade,
  created_by            uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now()
);
create index ad_campaign_mappings_campaign_idx on public.ad_campaign_mappings(campaign_id);

create or replace function public.ad_campaign_mappings_before()
returns trigger language plpgsql set search_path = public as $$
declare v_ext public.ad_external_campaigns%rowtype; v_account_client uuid; v_campaign_client uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'Mappings cannot be edited. Remove the mapping and create a new one.' using errcode = '55000';
  end if;
  if auth.uid() is not null and not (public.has_permission(new.organization_id, 'finance.write')
      or public.has_permission(new.organization_id, 'integrations.manage')) then
    raise exception 'You do not have permission to map campaigns' using errcode = '42501';
  end if;
  select * into v_ext from public.ad_external_campaigns where id = new.external_campaign_id;
  if v_ext.id is null or v_ext.organization_id <> new.organization_id then
    raise exception 'external campaign does not belong to this organization' using errcode = '23503';
  end if;
  perform public.fin_check_campaign(new.organization_id, null, new.campaign_id);
  select client_id into v_account_client from public.ad_accounts where id = v_ext.account_id;
  select client_id into v_campaign_client from public.projects where id = new.campaign_id;
  if v_account_client is not null and v_account_client <> v_campaign_client then
    raise exception 'This ad account belongs to another client' using errcode = '22023';
  end if;
  new.created_by := auth.uid();
  return new;
end $$;
create trigger ad_campaign_mappings_before before insert or update on public.ad_campaign_mappings
  for each row execute function public.ad_campaign_mappings_before();
create trigger ad_campaign_mappings_audit after insert or delete on public.ad_campaign_mappings
  for each row execute function public.financial_audit();

-- Removing a mapping removes the data that was imported through it (it can be
-- imported again); the removal is recorded in the financial audit log.
create or replace function public.ad_campaign_mappings_after_delete()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ext public.ad_external_campaigns%rowtype;
begin
  select * into v_ext from public.ad_external_campaigns where id = old.external_campaign_id;
  if v_ext.id is not null then
    delete from public.ad_performance_daily
    where campaign_id = old.campaign_id and platform = v_ext.platform and source = 'api'
      and external_campaign_id = v_ext.external_campaign_id;
  end if;
  return old;
end $$;
create trigger ad_campaign_mappings_after_delete after delete on public.ad_campaign_mappings
  for each row execute function public.ad_campaign_mappings_after_delete();

create table public.ad_sync_runs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  connection_id    uuid not null references public.ad_platform_connections(id) on delete cascade,
  account_id       uuid references public.ad_accounts(id) on delete cascade,
  kind             public.sync_kind not null,
  trigger          public.sync_trigger not null,
  date_from        date,
  date_to          date,
  status           public.sync_status not null default 'running',
  attempt          smallint not null default 1 check (attempt between 1 and 10),
  max_attempts     smallint not null default 3 check (max_attempts between 1 and 10),
  retry_of         uuid references public.ad_sync_runs(id) on delete set null,
  retryable        boolean not null default false,
  next_retry_at    timestamptz,
  rows_inserted    integer not null default 0,
  rows_updated     integer not null default 0,
  rows_unchanged   integer not null default 0,
  rows_skipped     integer not null default 0,
  error_code       text check (error_code is null or length(error_code) <= 80),
  error_message    text check (error_message is null or length(error_message) <= 2000),
  requested_by     uuid references public.profiles(id) on delete set null,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  check (date_from is null or date_to is null or date_from <= date_to)
);
create index ad_sync_runs_org_idx on public.ad_sync_runs(organization_id, started_at desc);
create index ad_sync_runs_account_idx on public.ad_sync_runs(account_id, started_at desc);
create index ad_sync_runs_retry_idx on public.ad_sync_runs(next_retry_at) where next_retry_at is not null;
-- At most one running sync per account and kind (a lock against overlapping runs).
create unique index ad_sync_runs_running_uidx on public.ad_sync_runs(coalesce(account_id, connection_id), kind)
  where status = 'running';

create table public.ad_sync_logs (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  run_id           uuid not null references public.ad_sync_runs(id) on delete cascade,
  level            text not null check (level in ('info', 'warning', 'error')),
  message          text not null check (length(message) <= 2000),
  detail           jsonb,
  created_at       timestamptz not null default now()
);
create index ad_sync_logs_run_idx on public.ad_sync_logs(run_id, id);

-- Platform-reported values as delivered, plus traceability.
alter table public.ad_performance_daily
  add column account_id       uuid references public.ad_accounts(id) on delete set null,
  add column sync_run_id      uuid references public.ad_sync_runs(id) on delete set null,
  add column reported_cpc     numeric(14,4) check (reported_cpc is null or reported_cpc >= 0),
  add column reported_cpm     numeric(14,4) check (reported_cpm is null or reported_cpm >= 0),
  add column reported_ctr     numeric(9,4) check (reported_ctr is null or reported_ctr >= 0),
  add column raw_metrics      jsonb,
  add column import_batch_id  uuid,
  add constraint ad_performance_api_external check (source <> 'api' or external_campaign_id is not null),
  -- A platform that does not report conversions leaves this empty rather than 0.
  alter column conversions drop not null;

/**
 * Delivery rows that count. When the API has supplied figures for a campaign,
 * platform and day, manual or imported rows for that same day are superseded
 * (kept, but not counted) so the same delivery is never added twice.
 */
create or replace function public.ad_performance_effective(p_org uuid)
returns setof public.ad_performance_daily language sql stable security invoker set search_path = public as $$
  select a.* from public.ad_performance_daily a
  where a.organization_id = p_org
    and (a.source = 'api' or not exists (
      select 1 from public.ad_performance_daily x
      where x.organization_id = a.organization_id and x.campaign_id = a.campaign_id and x.platform = a.platform
        and x.performance_date = a.performance_date and x.source = 'api'))
$$;

-- Same signature as Phase 3; delivery figures now come from the effective rows.
create or replace function public.finance_campaign_rollup(
  p_org uuid, p_from date default null, p_to date default null, p_client uuid default null,
  p_campaign uuid default null, p_platform public.ad_platform default null, p_currency char(3) default null)
returns table (
  campaign_id uuid, campaign_name text, client_id uuid, client_name text, status public.project_status,
  start_date date, end_date date,
  gross_revenue text, refunds text, net_revenue text, attributed_revenue text, verified_revenue text,
  unverified_count bigint, orders bigint, new_customers bigint,
  ad_spend text, production text, influencer text, agency_fees text, other_costs text,
  has_budget boolean, approved_budget text, expected_revenue text, expected_ad_spend text, expected_production text,
  expected_influencer text, expected_agency_fees text, expected_other text, budget_currency char(3),
  impressions bigint, clicks bigint, conversions text, leads bigint, reported_spend text
) language sql stable security invoker set search_path = public as $$
  with c as (
    select p.id, p.name, p.client_id, cl.name as client_name, p.status, p.start_date, p.end_date
    from public.projects p join public.clients cl on cl.id = p.client_id
    where p.organization_id = p_org and p.kind = 'campaign'
      and (p_client is null or p.client_id = p_client) and (p_campaign is null or p.id = p_campaign)
  ), rev as (
    select r.campaign_id,
      sum(r.gross_base) gross, sum(r.refunds_base) refunds, sum(r.net_base) net,
      sum(r.net_base) filter (where r.attribution_status = 'attributed') attributed,
      sum(r.net_base) filter (where r.verification_status = 'verified') verified,
      count(*) filter (where r.verification_status <> 'verified') unverified,
      sum(r.orders_count) orders, sum(r.new_customers) new_customers
    from public.fin_revenue_rows(p_org, p_from, p_to, p_client, p_campaign, p_platform, p_currency) r
    where r.campaign_id is not null group by r.campaign_id
  ), exp as (
    select e.campaign_id,
      sum(e.amount_base) filter (where e.category = 'advertising') ad_spend,
      sum(e.amount_base) filter (where e.category in ('photography', 'videography', 'graphic_design', 'editing', 'production', 'transportation')) production,
      sum(e.amount_base) filter (where e.category = 'influencers') influencer,
      sum(e.amount_base) filter (where e.category = 'agency_fees') agency_fees,
      sum(e.amount_base) filter (where e.category = 'other') other_costs
    from public.fin_expense_rows(p_org, p_from, p_to, p_client, p_campaign, p_platform, p_currency) e
    where e.campaign_id is not null group by e.campaign_id
  ), perf as (
    select a.campaign_id, sum(a.impressions) impressions, sum(a.clicks) clicks, sum(a.conversions) conversions,
      sum(a.leads) leads, sum(a.reported_spend_base) reported_spend
    from public.ad_performance_effective(p_org) a
    where (p_from is null or a.performance_date >= p_from) and (p_to is null or a.performance_date <= p_to)
      and (p_platform is null or a.platform = p_platform) and (p_currency is null or a.currency = p_currency)
    group by a.campaign_id
  )
  select c.id, c.name, c.client_id, c.client_name, c.status, c.start_date, c.end_date,
    coalesce(rev.gross, 0)::text, coalesce(rev.refunds, 0)::text, coalesce(rev.net, 0)::text,
    coalesce(rev.attributed, 0)::text, coalesce(rev.verified, 0)::text, coalesce(rev.unverified, 0),
    coalesce(rev.orders, 0), coalesce(rev.new_customers, 0),
    coalesce(exp.ad_spend, 0)::text, coalesce(exp.production, 0)::text, coalesce(exp.influencer, 0)::text,
    coalesce(exp.agency_fees, 0)::text, coalesce(exp.other_costs, 0)::text,
    b.id is not null,
    round(coalesce(b.approved_budget, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_revenue, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_ad_spend, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_production, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_influencer, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_agency_fees, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    round(coalesce(b.expected_other, 0) * coalesce(b.exchange_rate, 1), 2)::text,
    b.currency,
    coalesce(perf.impressions, 0)::bigint, coalesce(perf.clicks, 0)::bigint, coalesce(perf.conversions, 0)::text,
    coalesce(perf.leads, 0)::bigint, coalesce(perf.reported_spend, 0)::text
  from c
  left join rev on rev.campaign_id = c.id
  left join exp on exp.campaign_id = c.id
  left join perf on perf.campaign_id = c.id
  left join public.campaign_budgets b on b.campaign_id = c.id
  order by c.start_date desc nulls last, c.name
$$;

/** Platform-reported figures per campaign and platform, in the base currency. Never summed into revenue. */
create or replace function public.platform_reported_by_campaign(
  p_org uuid, p_from date, p_to date, p_client uuid default null, p_campaign uuid default null)
returns table (campaign_id uuid, platform public.ad_platform, reported_spend text, reported_value text,
  conversions text, impressions bigint, clicks bigint, days bigint, sources text[])
language sql stable security invoker set search_path = public as $$
  select a.campaign_id, a.platform,
    sum(a.reported_spend_base)::text,
    -- null when no day reported a value (e.g. TikTok without value tracking): not reported is not zero
    sum(round(a.reported_conversion_value * a.exchange_rate, 2))::text,
    sum(a.conversions)::text, sum(a.impressions)::bigint, sum(a.clicks)::bigint,
    count(distinct a.performance_date), array_agg(distinct a.source)
  from public.ad_performance_effective(p_org) a
  where a.performance_date between p_from and p_to
    and (p_client is null or a.client_id = p_client) and (p_campaign is null or a.campaign_id = p_campaign)
  group by a.campaign_id, a.platform
$$;

-- =============================================================================
-- 2. Imports
-- =============================================================================
create table public.import_batches (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  kind             public.import_kind not null,
  file_name        text not null check (length(file_name) between 1 and 255),
  row_count        integer not null check (row_count >= 0),
  inserted_count   integer not null default 0 check (inserted_count >= 0),
  skipped_count    integer not null default 0 check (skipped_count >= 0),
  -- Lets the app warn before the same file is imported twice (rows without an order reference cannot be deduplicated).
  file_sha256      text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$'),
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now()
);
create index import_batches_org_idx on public.import_batches(organization_id, created_at desc);
create index import_batches_hash_idx on public.import_batches(organization_id, file_sha256) where file_sha256 is not null;

alter table public.financial_revenues add column import_batch_id uuid references public.import_batches(id) on delete set null;
alter table public.financial_expenses add column import_batch_id uuid references public.import_batches(id) on delete set null;
alter table public.ad_performance_daily add constraint ad_performance_import_batch_fk
  foreign key (import_batch_id) references public.import_batches(id) on delete set null;

-- =============================================================================
-- 3. Attribution
-- =============================================================================
create table public.conversion_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  order_reference  text not null check (length(trim(order_reference)) between 1 and 120),
  converted_at     timestamptz not null,
  value            numeric(14,2) not null check (value >= 0),
  currency         char(3) not null references public.currencies(code),
  exchange_rate    numeric(18,8) not null check (exchange_rate > 0),
  value_base       numeric(16,2) generated always as (round(value * exchange_rate, 2)) stored,
  revenue_id       uuid references public.financial_revenues(id) on delete set null,
  source           text not null default 'import' check (source in ('import', 'manual')),
  import_batch_id  uuid references public.import_batches(id) on delete set null,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now()
);
-- One conversion per client order, however many platforms claim it.
create unique index conversion_events_order_uidx on public.conversion_events(organization_id, client_id, lower(trim(order_reference)));
create index conversion_events_org_date_idx on public.conversion_events(organization_id, converted_at);

create trigger conversion_events_audit after insert or delete on public.conversion_events
  for each row execute function public.financial_audit();

-- Sales recorded after their conversions get linked too.
create or replace function public.financial_revenues_link_conversions()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.order_reference is not null and new.voided_at is null then
    update public.conversion_events c set revenue_id = new.id
    where c.organization_id = new.organization_id and c.client_id = new.client_id and c.revenue_id is null
      and lower(trim(c.order_reference)) = lower(trim(new.order_reference));
  end if;
  return new;
end $$;
-- Only revenue_id may change on a conversion (set by the link above).
create or replace function public.conversion_events_before()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'revenue_id') = (to_jsonb(old) - 'revenue_id') then return new; end if;
    raise exception 'Conversions cannot be edited. Delete the conversion and import it again.' using errcode = '55000';
  end if;
  if not exists (select 1 from public.clients where id = new.client_id and organization_id = new.organization_id) then
    raise exception 'client does not belong to this organization' using errcode = '23503';
  end if;
  new.exchange_rate := public.fin_require_rate(new.organization_id, new.currency,
    (new.converted_at at time zone coalesce((select timezone from public.organizations where id = new.organization_id), 'UTC'))::date, null);
  select r.id into new.revenue_id from public.financial_revenues r
  where r.organization_id = new.organization_id and r.client_id = new.client_id and r.voided_at is null
    and lower(trim(r.order_reference)) = lower(trim(new.order_reference))
  limit 1;
  new.created_by := auth.uid();
  return new;
end $$;
create trigger conversion_events_before before insert or update on public.conversion_events
  for each row execute function public.conversion_events_before();
create trigger financial_revenues_link_conversions after insert on public.financial_revenues
  for each row execute function public.financial_revenues_link_conversions();

create table public.conversion_touchpoints (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  conversion_id         uuid not null references public.conversion_events(id) on delete cascade,
  platform              public.ad_platform not null,
  campaign_id           uuid references public.projects(id) on delete cascade,
  external_campaign_id  text check (external_campaign_id is null or length(external_campaign_id) <= 120),
  touched_at            timestamptz not null,
  interaction           public.touch_interaction not null default 'click',
  created_at            timestamptz not null default now(),
  check (campaign_id is not null or external_campaign_id is not null)
);
create unique index conversion_touchpoints_uidx on public.conversion_touchpoints
  (conversion_id, platform, touched_at, coalesce(campaign_id::text, external_campaign_id));
create index conversion_touchpoints_campaign_idx on public.conversion_touchpoints(campaign_id);

create or replace function public.conversion_touchpoints_before()
returns trigger language plpgsql set search_path = public as $$
declare v_conv public.conversion_events%rowtype; v_client uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'Touchpoints cannot be edited' using errcode = '55000';
  end if;
  select * into v_conv from public.conversion_events where id = new.conversion_id;
  if v_conv.id is null or v_conv.organization_id <> new.organization_id then
    raise exception 'conversion does not belong to this organization' using errcode = '23503';
  end if;
  if new.touched_at > v_conv.converted_at then
    raise exception 'A touchpoint cannot be after its conversion' using errcode = '22023';
  end if;
  -- Resolve an external campaign through the manual mapping (never by name).
  if new.campaign_id is null and new.external_campaign_id is not null then
    select m.campaign_id into new.campaign_id
    from public.ad_external_campaigns e join public.ad_campaign_mappings m on m.external_campaign_id = e.id
    where e.organization_id = new.organization_id and e.platform = new.platform
      and e.external_campaign_id = new.external_campaign_id
    limit 1;
  end if;
  if new.campaign_id is not null then
    perform public.fin_check_campaign(new.organization_id, v_conv.client_id, new.campaign_id);
  end if;
  return new;
end $$;
create trigger conversion_touchpoints_before before insert or update on public.conversion_touchpoints
  for each row execute function public.conversion_touchpoints_before();

create table public.attribution_settings (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations(id) on delete cascade,
  client_id            uuid references public.clients(id) on delete cascade,
  model                public.attribution_model not null default 'last_touch',
  click_window_days    smallint not null default 7 check (click_window_days between 1 and 90),
  view_window_days     smallint not null default 1 check (view_window_days between 0 and 30),
  position_first_pct   numeric(5,2) not null default 40 check (position_first_pct between 0 and 100),
  position_last_pct    numeric(5,2) not null default 40 check (position_last_pct between 0 and 100),
  notes                text check (notes is null or length(notes) <= 1000),
  updated_by           uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at           timestamptz not null default now(),
  check (position_first_pct + position_last_pct <= 100)
);
create unique index attribution_settings_uidx on public.attribution_settings(organization_id, coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid));
create or replace function public.attribution_settings_before()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.client_id is not null and not exists (select 1 from public.clients where id = new.client_id and organization_id = new.organization_id) then
    raise exception 'client does not belong to this organization' using errcode = '23503';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger attribution_settings_before before insert or update on public.attribution_settings
  for each row execute function public.attribution_settings_before();
create trigger attribution_settings_org_immutable before update on public.attribution_settings
  for each row execute function public.prevent_org_change();
create trigger attribution_settings_audit after insert or update or delete on public.attribution_settings
  for each row execute function public.financial_audit();

/**
 * AgencyOS-calculated attribution. Each conversion is counted once: its value
 * is split over the eligible touchpoints (inside the click or view window) by
 * the chosen model. Conversions with no eligible touchpoint are returned with
 * a null campaign (unattributed). Values are in the base currency.
 */
create or replace function public.attribution_by_campaign(
  p_org uuid, p_from date, p_to date, p_client uuid, p_model public.attribution_model,
  p_click_days integer, p_view_days integer, p_first_pct numeric default 40, p_last_pct numeric default 40)
returns table (campaign_id uuid, platform public.ad_platform, conversions text, attributed_value text, verified_value text)
language sql stable security invoker set search_path = public as $$
  with conv as (
    select c.*, (r.id is not null and r.verification_status = 'verified') as verified
    from public.conversion_events c
    left join public.financial_revenues r on r.id = c.revenue_id and r.voided_at is null
    where c.organization_id = p_org and (p_client is null or c.client_id = p_client)
      and (c.converted_at at time zone coalesce((select timezone from public.organizations where id = p_org), 'UTC'))::date
          between p_from and p_to
  ), tp as (
    select t.conversion_id, t.campaign_id, t.platform,
      row_number() over (partition by t.conversion_id order by t.touched_at, t.id) as rn,
      count(*) over (partition by t.conversion_id) as n
    from public.conversion_touchpoints t join conv c on c.id = t.conversion_id
    where t.campaign_id is not null
      and ((t.interaction = 'click' and t.touched_at >= c.converted_at - make_interval(days => p_click_days))
        or (t.interaction = 'view' and p_view_days > 0 and t.touched_at >= c.converted_at - make_interval(days => p_view_days)))
  ), w as (
    select tp.conversion_id, tp.campaign_id, tp.platform,
      case p_model
        when 'first_touch' then case when rn = 1 then 1::numeric else 0 end
        when 'last_touch' then case when rn = n then 1::numeric else 0 end
        else case
          when n = 1 then 1::numeric
          when n = 2 and p_first_pct + p_last_pct = 0 then 0.5
          when n = 2 then case when rn = 1 then p_first_pct / (p_first_pct + p_last_pct) else p_last_pct / (p_first_pct + p_last_pct) end
          when rn = 1 then p_first_pct / 100
          when rn = n then p_last_pct / 100
          else (100 - p_first_pct - p_last_pct) / 100 / (n - 2)
        end
      end as weight
    from tp
  ), credited as (
    select w.campaign_id, w.platform, sum(w.weight) conv, sum(c.value_base * w.weight) val,
      sum(c.value_base * w.weight) filter (where c.verified) ver
    from w join conv c on c.id = w.conversion_id
    where w.weight > 0
    group by w.campaign_id, w.platform
  ), unattributed as (
    select count(*)::numeric conv, sum(c.value_base) val, sum(c.value_base) filter (where c.verified) ver
    from conv c where not exists (select 1 from w where w.conversion_id = c.id and w.weight > 0)
  )
  select credited.campaign_id, credited.platform, round(credited.conv, 4)::text, round(credited.val, 2)::text,
    round(coalesce(credited.ver, 0), 2)::text
  from credited
  union all
  select null::uuid, null::public.ad_platform, u.conv::text, round(u.val, 2)::text, round(coalesce(u.ver, 0), 2)::text
  from unattributed u where u.conv > 0
$$;

-- =============================================================================
-- 4. Import commit (atomic; SECURITY INVOKER so RLS and every trigger apply).
-- The server validates and normalizes rows first and shows a preview; this
-- function inserts them in one transaction, so an import is all or nothing.
-- Rows that already exist (same order reference, or the same campaign,
-- platform, day and external campaign) are skipped, never overwritten.
-- =============================================================================
create or replace function public.commit_import(p_org uuid, p_kind public.import_kind, p_file_name text, p_rows jsonb,
  p_file_sha256 text default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_batch uuid;
  v_total integer := jsonb_array_length(p_rows);
  v_inserted integer := 0;
  v_n integer;
begin
  if not public.has_permission(p_org, 'finance.write') then
    raise exception 'You do not have permission to import financial data' using errcode = '42501';
  end if;
  if v_total = 0 then
    raise exception 'The file has no rows to import' using errcode = '22023';
  end if;
  if v_total > 5000 then
    raise exception 'Import at most 5,000 rows at a time' using errcode = '22023';
  end if;

  insert into public.import_batches (organization_id, kind, file_name, row_count, file_sha256)
  values (p_org, p_kind, left(p_file_name, 255), v_total, lower(p_file_sha256)) returning id into v_batch;

  if p_kind = 'sales' then
    insert into public.financial_revenues (organization_id, client_id, campaign_id, revenue_date, amount, refund_amount,
      currency, exchange_rate, source, attribution_status, ad_platform, order_reference, orders_count, new_customers,
      verification_status, description, import_batch_id)
    select p_org, r.client_id, r.campaign_id, r.revenue_date, r.amount, coalesce(r.refund_amount, 0),
      r.currency, null, coalesce(r.source, 'client_reported'), coalesce(r.attribution_status, 'unattributed'), r.ad_platform,
      nullif(trim(r.order_reference), ''), r.orders_count, r.new_customers, 'unverified', r.description, v_batch
    from jsonb_to_recordset(p_rows) as r(client_id uuid, campaign_id uuid, revenue_date date, amount numeric, refund_amount numeric,
      currency char(3), source public.revenue_source, attribution_status public.attribution_status, ad_platform public.ad_platform,
      order_reference text, orders_count integer, new_customers integer, description text)
    where r.order_reference is null or not exists (
      select 1 from public.financial_revenues x
      where x.organization_id = p_org and x.client_id = r.client_id and x.voided_at is null
        and lower(trim(x.order_reference)) = lower(trim(r.order_reference)));
    get diagnostics v_inserted = row_count;

  elsif p_kind = 'expenses' then
    insert into public.financial_expenses (organization_id, client_id, campaign_id, category, expense_date, amount, currency,
      exchange_rate, description, vendor, paid_by, payment_status, payment_method, ad_platform, import_batch_id)
    select p_org, r.client_id, r.campaign_id, r.category, r.expense_date, r.amount, r.currency, null, r.description, r.vendor,
      coalesce(r.paid_by, 'client'), coalesce(r.payment_status, 'unpaid'), r.payment_method, r.ad_platform, v_batch
    from jsonb_to_recordset(p_rows) as r(client_id uuid, campaign_id uuid, category public.expense_category, expense_date date,
      amount numeric, currency char(3), description text, vendor text, paid_by public.expense_bearer,
      payment_status public.expense_payment_status, payment_method public.payment_method, ad_platform public.ad_platform);
    get diagnostics v_inserted = row_count;

  elsif p_kind = 'ad_performance' then
    insert into public.ad_performance_daily (organization_id, campaign_id, client_id, platform, performance_date, source,
      external_campaign_id, impressions, reach, clicks, conversions, leads, reported_spend, reported_conversion_value,
      reported_roas, reported_cpc, reported_cpm, reported_ctr, currency, exchange_rate, notes, import_batch_id)
    select p_org, r.campaign_id, null, r.platform, r.performance_date, 'import', nullif(trim(r.external_campaign_id), ''),
      coalesce(r.impressions, 0), r.reach, coalesce(r.clicks, 0), coalesce(r.conversions, 0), coalesce(r.leads, 0),
      coalesce(r.reported_spend, 0), r.reported_conversion_value, r.reported_roas, r.reported_cpc, r.reported_cpm,
      r.reported_ctr, r.currency, 1, r.notes, v_batch
    from jsonb_to_recordset(p_rows) as r(campaign_id uuid, platform public.ad_platform, performance_date date,
      external_campaign_id text, impressions bigint, reach bigint, clicks bigint, conversions numeric, leads integer,
      reported_spend numeric, reported_conversion_value numeric, reported_roas numeric, reported_cpc numeric,
      reported_cpm numeric, reported_ctr numeric, currency char(3), notes text)
    on conflict (campaign_id, platform, performance_date, coalesce(external_campaign_id, '')) do nothing;
    get diagnostics v_inserted = row_count;

  else -- conversions: one row per touchpoint (or one row with no touchpoint)
    drop table if exists _conv; drop table if exists _new;
    create temp table _conv on commit drop as
      select * from jsonb_to_recordset(p_rows) as r(client_id uuid, order_reference text, converted_at timestamptz,
        value numeric, currency char(3), platform public.ad_platform, campaign_id uuid, external_campaign_id text,
        touched_at timestamptz, interaction public.touch_interaction);
    create temp table _new on commit drop as select null::uuid id, null::uuid client_id, null::text ref limit 0;
    with ins as (
      insert into public.conversion_events (organization_id, client_id, order_reference, converted_at, value, currency,
        exchange_rate, source, import_batch_id)
      select distinct on (c.client_id, lower(trim(c.order_reference)))
        p_org, c.client_id, trim(c.order_reference), c.converted_at, c.value, c.currency, 1, 'import', v_batch
      from _conv c
      where not exists (select 1 from public.conversion_events x
        where x.organization_id = p_org and x.client_id = c.client_id
          and lower(trim(x.order_reference)) = lower(trim(c.order_reference)))
      order by c.client_id, lower(trim(c.order_reference))
      returning id, client_id, lower(trim(order_reference)) ref
    ) insert into _new select * from ins;
    get diagnostics v_inserted = row_count;
    insert into public.conversion_touchpoints (organization_id, conversion_id, platform, campaign_id, external_campaign_id,
      touched_at, interaction)
    select distinct on (n.id, c.platform, c.touched_at, coalesce(c.campaign_id::text, c.external_campaign_id))
      p_org, n.id, c.platform, c.campaign_id, nullif(trim(c.external_campaign_id), ''), c.touched_at, coalesce(c.interaction, 'click')
    from _conv c join _new n on n.client_id = c.client_id and n.ref = lower(trim(c.order_reference))
    where c.platform is not null and c.touched_at is not null
      and (c.campaign_id is not null or nullif(trim(c.external_campaign_id), '') is not null);
    -- v_total counts conversions, not file rows, for this kind
    select count(distinct (client_id, lower(trim(order_reference)))) into v_n from _conv;
    v_total := v_n;
  end if;

  update public.import_batches set inserted_count = v_inserted, skipped_count = greatest(v_total - v_inserted, 0)
  where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'inserted', v_inserted, 'skipped', greatest(v_total - v_inserted, 0));
end $$;

-- =============================================================================
-- 5. Notifications (in-app)
-- =============================================================================
create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  kind             public.notification_kind not null,
  title            text not null check (length(title) between 1 and 200),
  body             text check (body is null or length(body) <= 1000),
  link             text check (link is null or (link ~ '^/[A-Za-z0-9/_?=&.%-]*$' and link !~ '^//')),
  dedupe_key       text check (dedupe_key is null or length(dedupe_key) <= 200),
  read_at          timestamptz,
  created_at       timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id, organization_id, created_at desc);
create unique index notifications_dedupe_uidx on public.notifications(user_id, dedupe_key) where dedupe_key is not null;

create table public.notification_preferences (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  kind             public.notification_kind not null,
  in_app           boolean not null default true,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, user_id, kind)
);

-- Internal: create a notification unless the person turned that kind off.
create or replace function public.notify(p_org uuid, p_user uuid, p_kind public.notification_kind, p_title text,
  p_body text, p_link text, p_dedupe text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  if not exists (select 1 from public.organization_members where organization_id = p_org and user_id = p_user and status = 'active') then
    return;
  end if;
  if exists (select 1 from public.notification_preferences
             where organization_id = p_org and user_id = p_user and kind = p_kind and not in_app) then
    return;
  end if;
  insert into public.notifications (organization_id, user_id, kind, title, body, link, dedupe_key)
  values (p_org, p_user, p_kind, left(p_title, 200), left(p_body, 1000), p_link, p_dedupe)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

create or replace function public.mark_notifications_read(p_org uuid, p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  update public.notifications set read_at = now()
  where organization_id = p_org and user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics v = row_count;
  return v;
end $$;

-- Task assigned to someone (not when people assign themselves).
create or replace function public.tasks_notify_assignee()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.assignee_id is not null and new.assignee_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform public.notify(new.organization_id, new.assignee_id, 'task_assigned', 'Task assigned to you: ' || new.title,
      case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'FMDD Mon YYYY') end,
      '/tasks/' || new.id, 'task_assigned:' || new.id || ':' || new.assignee_id || ':' || extract(epoch from now())::bigint);
  end if;
  return new;
end $$;
create trigger tasks_notify_assignee after insert or update of assignee_id on public.tasks
  for each row execute function public.tasks_notify_assignee();

-- New approval request or new round: the people who must review it.
create or replace function public.approval_requests_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if tg_op = 'UPDATE' and new.current_round = old.current_round then return new; end if;
  if new.status <> 'pending' then return new; end if;
  if new.audience = 'client' then
    for v_user in select user_id from public.organization_members
                  where organization_id = new.organization_id and role = 'client' and status = 'active' and client_id = new.client_id loop
      perform public.notify(new.organization_id, v_user, 'approval_requested', 'Ready for your review: ' || new.title,
        case when new.current_round > 1 then 'Revision ' || new.current_round end,
        '/portal/approvals/' || new.id, 'approval:' || new.id || ':' || new.current_round);
    end loop;
  else
    for v_user in select public.members_with_permission(new.organization_id, 'approvals.review') loop
      if v_user is distinct from new.submitted_by then
        perform public.notify(new.organization_id, v_user, 'approval_requested', 'Review requested: ' || new.title,
          case when new.current_round > 1 then 'Revision ' || new.current_round end,
          '/studio/approvals/' || new.id, 'approval:' || new.id || ':' || new.current_round);
      end if;
    end loop;
  end if;
  return new;
end $$;
create trigger approval_requests_notify after insert or update of current_round on public.approval_requests
  for each row execute function public.approval_requests_notify();

-- A decision (or a client comment) goes back to the person who submitted.
create or replace function public.approval_decisions_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_req public.approval_requests%rowtype;
begin
  if new.internal_only or (new.kind = 'comment' and not new.by_client) then return new; end if;
  select * into v_req from public.approval_requests where id = new.request_id;
  if v_req.submitted_by is null or v_req.submitted_by = new.decided_by then return new; end if;
  perform public.notify(new.organization_id, v_req.submitted_by, 'approval_decided',
    case new.kind when 'approved' then 'Approved: ' when 'rejected' then 'Rejected: '
                  when 'changes_requested' then 'Changes requested: ' else 'New client comment: ' end || v_req.title,
    left(new.comment, 200), '/studio/approvals/' || v_req.id, 'decision:' || new.id);
  return new;
end $$;
create trigger approval_decisions_notify after insert on public.approval_decisions
  for each row execute function public.approval_decisions_notify();

-- Payments: people who manage invoices.
create or replace function public.payments_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = new.invoice_id;
  for v_user in select public.members_with_permission(new.organization_id, 'invoices.write') loop
    if v_user is distinct from auth.uid() then
      perform public.notify(new.organization_id, v_user, 'payment_received',
        'Payment received for ' || v_inv.invoice_number, new.amount::text || ' ' || new.currency,
        '/finance/invoices/' || new.invoice_id, 'payment:' || new.id);
    end if;
  end loop;
  return new;
end $$;
create trigger payments_notify after insert on public.payments
  for each row execute function public.payments_notify();

/** Due-date notifications. Run by the scheduler (service role) once or more a day; duplicates are suppressed. */
create or replace function public.run_scheduled_notifications(p_org uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_today date := public.org_today(p_org);
  r record; v_user uuid; v_count integer := 0;
begin
  for r in select id, title, assignee_id, due_date from public.tasks
           where organization_id = p_org and assignee_id is not null and status <> 'completed'
             and due_date is not null and due_date <= v_today + 1 loop
    perform public.notify(p_org, r.assignee_id, 'task_due',
      case when r.due_date < v_today then 'Overdue: ' when r.due_date = v_today then 'Due today: ' else 'Due tomorrow: ' end || r.title,
      'Due ' || to_char(r.due_date, 'FMDD Mon YYYY'), '/tasks/' || r.id,
      'task_due:' || r.id || ':' || case when r.due_date < v_today then 'overdue' else r.due_date::text end);
    v_count := v_count + 1;
  end loop;
  for r in select id, invoice_number, due_date from public.invoices
           where organization_id = p_org and status in ('sent', 'partially_paid', 'overdue') and due_date < v_today loop
    for v_user in select public.members_with_permission(p_org, 'invoices.write') loop
      perform public.notify(p_org, v_user, 'invoice_overdue', 'Invoice overdue: ' || r.invoice_number,
        'Was due ' || to_char(r.due_date, 'FMDD Mon YYYY'), '/finance/invoices/' || r.id, 'invoice_overdue:' || r.id);
    end loop;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- =============================================================================
-- 6. Financial alerts
-- =============================================================================
create table public.financial_alert_rules (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  kind             public.alert_kind not null,
  enabled          boolean not null default true,
  threshold        numeric(14,2) not null check (threshold >= 0),
  min_amount       numeric(14,2) not null default 0 check (min_amount >= 0),
  updated_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at       timestamptz not null default now(),
  primary key (organization_id, kind)
);

create or replace function public.alert_rule_defaults()
returns table (kind public.alert_kind, threshold numeric, min_amount numeric)
language sql immutable set search_path = public as $$
  values ('budget_warning'::public.alert_kind, 90::numeric, 0::numeric),  -- % of approved budget spent
         ('budget_overrun', 100, 0),          -- % of approved budget
         ('low_roas', 1, 1000),                -- ROAS below this, once ad spend reaches min_amount
         ('negative_profit', 0, 0),            -- completed campaigns with a loss
         ('overdue_invoice', 0, 0),            -- days past due
         ('unverified_revenue', 30, 0),        -- days a sale may stay unverified
         ('platform_overclaim', 50, 1000),     -- % platform value above actual revenue
         ('sync_failure', 0, 0),
         ('token_expiring', 7, 0)              -- days before expiry
$$;

create or replace function public.seed_alert_rules(p_org uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.financial_alert_rules (organization_id, kind, threshold, min_amount, updated_by)
  select p_org, d.kind, d.threshold, d.min_amount, null from public.alert_rule_defaults() d
  on conflict do nothing
$$;
select public.seed_alert_rules(id) from public.organizations;
create or replace function public.organizations_seed_alert_rules()
returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.seed_alert_rules(new.id); return new; end $$;
create trigger organizations_seed_alert_rules after insert on public.organizations
  for each row execute function public.organizations_seed_alert_rules();

create or replace function public.financial_alert_rules_before()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind in ('budget_warning', 'budget_overrun', 'platform_overclaim') and new.threshold > 1000 then
    raise exception 'Percentage thresholds must be 1000 or less' using errcode = '23514';
  end if;
  if new.kind in ('overdue_invoice', 'unverified_revenue', 'token_expiring') and new.threshold <> trunc(new.threshold) then
    raise exception 'Day thresholds must be whole days' using errcode = '23514';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger financial_alert_rules_before before update on public.financial_alert_rules
  for each row execute function public.financial_alert_rules_before();
create trigger financial_alert_rules_org_immutable before update on public.financial_alert_rules
  for each row execute function public.prevent_org_change();
create trigger financial_alert_rules_audit after update on public.financial_alert_rules
  for each row execute function public.financial_audit();

create table public.financial_alerts (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations(id) on delete cascade,
  kind                public.alert_kind not null,
  severity            public.alert_severity not null,
  dedupe_key          text not null,
  client_id           uuid references public.clients(id) on delete cascade,
  campaign_id         uuid references public.projects(id) on delete cascade,
  entity_type         text,
  entity_id           uuid,
  title               text not null,
  message             text not null,
  link                text,
  metric_value        numeric(18,4),
  threshold           numeric(14,2),
  status              public.alert_status not null default 'open',
  first_detected_at   timestamptz not null default now(),
  last_detected_at    timestamptz not null default now(),
  acknowledged_by     uuid references public.profiles(id) on delete set null,
  acknowledged_at     timestamptz,
  resolved_at         timestamptz,
  delivered_at        timestamptz
);
create unique index financial_alerts_live_uidx on public.financial_alerts(organization_id, dedupe_key) where status <> 'resolved';
create index financial_alerts_org_idx on public.financial_alerts(organization_id, status, last_detected_at desc);

-- Where alerts are delivered outside the app. The webhook URL itself is a
-- secret kept encrypted in org_secrets (service role only).
create table public.alert_delivery_settings (
  organization_id  uuid primary key references public.organizations(id) on delete cascade,
  enabled          boolean not null default false,
  min_severity     public.alert_severity not null default 'warning',
  webhook_host     text check (webhook_host is null or length(webhook_host) <= 255),
  last_delivery_at timestamptz,
  last_delivery_error text check (last_delivery_error is null or length(last_delivery_error) <= 500),
  updated_by       uuid references public.profiles(id) on delete set null,
  updated_at       timestamptz not null default now()
);

create table public.org_secrets (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  name             text not null check (name in ('alert_webhook_url')),
  value_enc        text not null,
  key_version      smallint not null default 1,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, name)
);

/**
 * Detects alert conditions and keeps financial_alerts in step: new conditions
 * open an alert (and notify), persisting ones are refreshed, and conditions
 * that cleared are resolved. Callable by finance.read users or the scheduler.
 */
create or replace function public.evaluate_financial_alerts(p_org uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_today date := public.org_today(p_org);
  v_opened integer := 0; v_resolved integer := 0;
  r record; v_id uuid; v_user uuid; v_perm text;
begin
  if auth.uid() is not null and not public.has_permission(p_org, 'finance.read') then
    raise exception 'You do not have permission to check financial alerts' using errcode = '42501';
  end if;

  drop table if exists _cand;
  create temp table _cand (kind public.alert_kind, severity public.alert_severity, dedupe_key text, client_id uuid,
    campaign_id uuid, entity_type text, entity_id uuid, title text, message text, link text, metric numeric, threshold numeric)
    on commit drop;

  -- Campaign conditions from the rollup (all time).
  insert into _cand
  with rules as (select * from public.financial_alert_rules where organization_id = p_org and enabled),
  cr as (
    select c.*, (c.ad_spend::numeric + c.production::numeric + c.influencer::numeric + c.agency_fees::numeric
                 + c.other_costs::numeric) as costs
    from public.finance_campaign_rollup(p_org) c where c.status <> 'cancelled'
  )
  select 'budget_overrun'::public.alert_kind, 'critical'::public.alert_severity, 'budget_overrun:' || cr.campaign_id, cr.client_id, cr.campaign_id,
    'campaign', cr.campaign_id, 'Over budget: ' || cr.campaign_name,
    'Costs are ' || round(cr.costs / cr.approved_budget::numeric * 100, 1) || '% of the approved budget.',
    '/finance/campaigns/' || cr.campaign_id, round(cr.costs / cr.approved_budget::numeric * 100, 4), ru.threshold
  from cr join rules ru on ru.kind = 'budget_overrun'
  where cr.has_budget and cr.approved_budget::numeric > 0 and cr.costs > cr.approved_budget::numeric * ru.threshold / 100
  union all
  select 'budget_warning', 'warning', 'budget_warning:' || cr.campaign_id, cr.client_id, cr.campaign_id, 'campaign', cr.campaign_id,
    'Approaching budget: ' || cr.campaign_name,
    'Costs are ' || round(cr.costs / cr.approved_budget::numeric * 100, 1) || '% of the approved budget.',
    '/finance/campaigns/' || cr.campaign_id, round(cr.costs / cr.approved_budget::numeric * 100, 4), ru.threshold
  from cr join rules ru on ru.kind = 'budget_warning'
  where cr.has_budget and cr.approved_budget::numeric > 0 and cr.costs >= cr.approved_budget::numeric * ru.threshold / 100
    and not exists (select 1 from rules o where o.kind = 'budget_overrun'
                    and cr.costs > cr.approved_budget::numeric * o.threshold / 100)
  union all
  select 'low_roas', 'warning', 'roas:' || cr.campaign_id, cr.client_id, cr.campaign_id, 'campaign', cr.campaign_id,
    'Low ROAS: ' || cr.campaign_name,
    'ROAS is ' || round(cr.net_revenue::numeric / cr.ad_spend::numeric, 2) || ' (net revenue ÷ ad spend), below ' || ru.threshold || '.',
    '/finance/campaigns/' || cr.campaign_id, round(cr.net_revenue::numeric / cr.ad_spend::numeric, 4), ru.threshold
  from cr join rules ru on ru.kind = 'low_roas'
  where cr.ad_spend::numeric > 0 and cr.ad_spend::numeric >= ru.min_amount
    and cr.net_revenue::numeric / cr.ad_spend::numeric < ru.threshold
  union all
  select 'negative_profit', 'critical', 'loss:' || cr.campaign_id, cr.client_id, cr.campaign_id, 'campaign', cr.campaign_id,
    'Loss on completed campaign: ' || cr.campaign_name,
    'Net revenue minus costs is ' || (cr.net_revenue::numeric - cr.costs) || ' in the base currency.',
    '/finance/campaigns/' || cr.campaign_id, cr.net_revenue::numeric - cr.costs, ru.threshold
  from cr join rules ru on ru.kind = 'negative_profit'
  where cr.status = 'completed' and cr.costs > 0 and cr.net_revenue::numeric - cr.costs < -ru.threshold
  union all
  select 'platform_overclaim', 'info', 'overclaim:' || cr.campaign_id, cr.client_id, cr.campaign_id, 'campaign', cr.campaign_id,
    'Platforms claim more than actual sales: ' || cr.campaign_name,
    'Platform-reported conversion value (all platforms) is ' || pr.v || ' against ' || cr.net_revenue || ' recorded net revenue.',
    '/finance/attribution?campaign=' || cr.campaign_id, pr.v, ru.threshold
  from cr join rules ru on ru.kind = 'platform_overclaim'
  join lateral (select sum(round(coalesce(a.reported_conversion_value, 0) * a.exchange_rate, 2)) v
                from public.ad_performance_effective(p_org) a where a.campaign_id = cr.campaign_id) pr on true
  where pr.v >= ru.min_amount and pr.v > cr.net_revenue::numeric * (1 + ru.threshold / 100);

  -- Overdue invoices.
  insert into _cand
  select 'overdue_invoice'::public.alert_kind, 'warning'::public.alert_severity, 'invoice:' || i.id, i.client_id, i.project_id, 'invoice', i.id,
    'Invoice overdue: ' || i.invoice_number,
    (v_today - i.due_date) || ' days past due; ' || i.balance_due || ' ' || i.currency || ' outstanding.',
    '/finance/invoices/' || i.id, v_today - i.due_date, ru.threshold
  from public.invoices i join public.financial_alert_rules ru on ru.organization_id = p_org and ru.kind = 'overdue_invoice' and ru.enabled
  where i.organization_id = p_org and i.status in ('sent', 'partially_paid', 'overdue') and i.balance_due > 0
    and v_today - i.due_date > ru.threshold;

  -- Unverified sales, grouped per client.
  insert into _cand
  select 'unverified_revenue'::public.alert_kind, 'info'::public.alert_severity, 'unverified:' || fr.client_id, fr.client_id, null, 'client', fr.client_id,
    'Unverified sales: ' || cl.name,
    count(*) || case when count(*) = 1 then ' sale older than ' else ' sales older than ' end || ru.threshold::integer
      || case when count(*) = 1 then ' days is still unverified.' else ' days are still unverified.' end,
    '/finance/ledger?client=' || fr.client_id || '&verification=unverified', count(*), ru.threshold
  from public.financial_revenues fr join public.clients cl on cl.id = fr.client_id
  join public.financial_alert_rules ru on ru.organization_id = p_org and ru.kind = 'unverified_revenue' and ru.enabled
  where fr.organization_id = p_org and fr.voided_at is null and fr.verification_status = 'unverified'
    and fr.revenue_date < v_today - ru.threshold::integer
  group by fr.client_id, cl.name, ru.threshold;

  -- Integrations.
  insert into _cand
  select 'token_expiring'::public.alert_kind, case when c.status in ('expired', 'revoked') or c.token_expires_at <= now() then 'critical' else 'warning' end::public.alert_severity,
    'token:' || c.id, null, null, 'integration', c.id,
    case when c.status in ('expired', 'revoked') or c.token_expires_at <= now()
         then 'Reconnect ' || initcap(c.platform::text) || ' (' || coalesce(c.external_user_name, c.external_user_id) || ')'
         else initcap(c.platform::text) || ' access expires soon' end,
    case when c.status = 'revoked' then 'Access was revoked on the platform. Sync is paused until it is reconnected.'
         when c.status = 'expired' or c.token_expires_at <= now() then 'The access token has expired. Sync is paused until it is reconnected.'
         else 'The access token expires on ' || to_char(c.token_expires_at at time zone 'UTC', 'FMDD Mon YYYY') || '. Reconnect before then.' end,
    '/settings/integrations', extract(epoch from (c.token_expires_at - now())) / 86400, ru.threshold
  from public.ad_platform_connections c
  join public.financial_alert_rules ru on ru.organization_id = p_org and ru.kind = 'token_expiring' and ru.enabled
  where c.organization_id = p_org and c.status <> 'disconnected'
    and (c.status in ('expired', 'revoked') or c.token_expires_at < now() + make_interval(days => ru.threshold::integer));

  insert into _cand
  select 'sync_failure'::public.alert_kind, 'warning'::public.alert_severity, 'sync:' || a.id, a.client_id, null, 'ad_account', a.id,
    'Sync failing: ' || a.name, coalesce(left(lr.error_message, 300), 'The last sync failed.'),
    '/finance/integrations?account=' || a.id, lr.attempt, null
  from public.ad_accounts a
  join public.financial_alert_rules ru on ru.organization_id = p_org and ru.kind = 'sync_failure' and ru.enabled
  join lateral (select * from public.ad_sync_runs s where s.account_id = a.id and s.kind = 'performance'
                order by s.started_at desc limit 1) lr on true
  where a.organization_id = p_org and a.is_selected and lr.status = 'failed' and lr.next_retry_at is null;

  -- Refresh persisting alerts.
  update public.financial_alerts f set severity = c.severity, title = c.title, message = c.message, link = c.link,
    metric_value = c.metric, threshold = c.threshold, last_detected_at = now()
  from _cand c where f.organization_id = p_org and f.dedupe_key = c.dedupe_key and f.status <> 'resolved';

  -- Open new ones and notify.
  for r in select c.* from _cand c
           where not exists (select 1 from public.financial_alerts f
                             where f.organization_id = p_org and f.dedupe_key = c.dedupe_key and f.status <> 'resolved') loop
    insert into public.financial_alerts (organization_id, kind, severity, dedupe_key, client_id, campaign_id, entity_type,
      entity_id, title, message, link, metric_value, threshold)
    values (p_org, r.kind, r.severity, r.dedupe_key, r.client_id, r.campaign_id, r.entity_type, r.entity_id, r.title,
      r.message, r.link, r.metric, r.threshold)
    returning id into v_id;
    v_opened := v_opened + 1;
    v_perm := case when r.kind in ('sync_failure', 'token_expiring') then 'integrations.manage' else 'finance.read' end;
    for v_user in select public.members_with_permission(p_org, v_perm) loop
      perform public.notify(p_org, v_user,
        case when v_perm = 'integrations.manage' then 'integration' else 'financial_alert' end::public.notification_kind,
        r.title, r.message, coalesce(r.link, '/finance/alerts'), 'alert:' || v_id);
    end loop;
  end loop;

  -- Resolve cleared conditions.
  update public.financial_alerts f set status = 'resolved', resolved_at = now()
  where f.organization_id = p_org and f.status <> 'resolved'
    and not exists (select 1 from _cand c where c.dedupe_key = f.dedupe_key);
  get diagnostics v_resolved = row_count;

  return jsonb_build_object('opened', v_opened, 'resolved', v_resolved,
    'open', (select count(*) from public.financial_alerts where organization_id = p_org and status <> 'resolved'));
end $$;

create or replace function public.acknowledge_financial_alert(p_alert uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.financial_alerts%rowtype;
begin
  select * into v from public.financial_alerts where id = p_alert;
  if v.id is null or not (public.has_permission(v.organization_id, 'finance.read')
      or (v.kind in ('sync_failure', 'token_expiring') and public.has_permission(v.organization_id, 'integrations.manage'))) then
    raise exception 'Alert not found' using errcode = '42501';
  end if;
  if v.status <> 'open' then
    raise exception 'Only open alerts can be acknowledged' using errcode = '55000';
  end if;
  update public.financial_alerts set status = 'acknowledged', acknowledged_by = auth.uid(), acknowledged_at = now()
  where id = p_alert;
end $$;

-- =============================================================================
-- 7. Forecasts (saved snapshots)
-- =============================================================================
create table public.financial_forecasts (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  name                   text not null check (length(trim(name)) between 1 and 120),
  client_id              uuid references public.clients(id) on delete cascade,
  campaign_id            uuid references public.projects(id) on delete cascade,
  method                 public.forecast_method not null,
  history_months         smallint not null check (history_months between 3 and 36),
  horizon_months         smallint not null check (horizon_months between 1 and 24),
  growth_adjustment_pct  numeric(6,2) not null default 0 check (growth_adjustment_pct between -100 and 500),
  base_currency          char(3) not null references public.currencies(code),
  first_period           date not null check (extract(day from first_period) = 1),
  assumptions            jsonb not null default '{}'::jsonb,
  notes                  text check (notes is null or length(notes) <= 2000),
  created_by             uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at             timestamptz not null default now()
);
create index financial_forecasts_org_idx on public.financial_forecasts(organization_id, created_at desc);

create table public.financial_forecast_lines (
  forecast_id      uuid not null references public.financial_forecasts(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  period           date not null check (extract(day from period) = 1),
  metric           text not null check (metric in ('net_revenue', 'ad_spend', 'total_costs', 'agency_invoiced', 'collected')),
  expected         numeric(16,2) not null,
  lower_bound      numeric(16,2),
  upper_bound      numeric(16,2),
  primary key (forecast_id, period, metric)
);

create or replace function public.financial_forecasts_before()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Saved forecasts are snapshots and cannot be edited' using errcode = '55000';
  end if;
  if new.client_id is not null and not exists (select 1 from public.clients where id = new.client_id and organization_id = new.organization_id) then
    raise exception 'client does not belong to this organization' using errcode = '23503';
  end if;
  perform public.fin_check_campaign(new.organization_id, new.client_id, new.campaign_id);
  new.base_currency := (select base_currency from public.organizations where id = new.organization_id);
  new.created_by := auth.uid();
  return new;
end $$;
create trigger financial_forecasts_before before insert or update on public.financial_forecasts
  for each row execute function public.financial_forecasts_before();
create trigger financial_forecasts_audit after insert or delete on public.financial_forecasts
  for each row execute function public.financial_audit();

create or replace function public.financial_forecast_lines_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Saved forecasts are snapshots and cannot be edited' using errcode = '55000';
  end if;
  if not exists (select 1 from public.financial_forecasts where id = new.forecast_id and organization_id = new.organization_id) then
    raise exception 'forecast does not belong to this organization' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger financial_forecast_lines_guard before insert or update on public.financial_forecast_lines
  for each row execute function public.financial_forecast_lines_guard();

/** Saves a forecast and its lines in one transaction (SECURITY INVOKER). */
create or replace function public.save_forecast(p_org uuid, p_header jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 24 * 5 then
    raise exception 'A forecast needs between 1 and 120 lines' using errcode = '22023';
  end if;
  insert into public.financial_forecasts (organization_id, name, client_id, campaign_id, method, history_months,
    horizon_months, growth_adjustment_pct, base_currency, first_period, assumptions, notes)
  select p_org, h.name, h.client_id, h.campaign_id, h.method, h.history_months, h.horizon_months,
    coalesce(h.growth_adjustment_pct, 0), 'XXX', h.first_period, coalesce(h.assumptions, '{}'::jsonb), h.notes
  from jsonb_to_record(p_header) as h(name text, client_id uuid, campaign_id uuid, method public.forecast_method,
    history_months smallint, horizon_months smallint, growth_adjustment_pct numeric, first_period date, assumptions jsonb, notes text)
  returning id into v_id;
  insert into public.financial_forecast_lines (forecast_id, organization_id, period, metric, expected, lower_bound, upper_bound)
  select v_id, p_org, l.period, l.metric, l.expected, l.lower_bound, l.upper_bound
  from jsonb_to_recordset(p_lines) as l(period date, metric text, expected numeric, lower_bound numeric, upper_bound numeric);
  return v_id;
end $$;

-- =============================================================================
-- 8. Activity feed permissions and RLS
-- =============================================================================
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
    when 'integration' then 'finance.read' when 'ad_account' then 'finance.read'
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

alter table public.ad_platform_connections enable row level security;
alter table public.ad_platform_tokens enable row level security;
alter table public.ad_oauth_states enable row level security;
alter table public.ad_accounts enable row level security;
alter table public.ad_external_campaigns enable row level security;
alter table public.ad_campaign_mappings enable row level security;
alter table public.ad_sync_runs enable row level security;
alter table public.ad_sync_logs enable row level security;
alter table public.import_batches enable row level security;
alter table public.conversion_events enable row level security;
alter table public.conversion_touchpoints enable row level security;
alter table public.attribution_settings enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.financial_alert_rules enable row level security;
alter table public.financial_alerts enable row level security;
alter table public.alert_delivery_settings enable row level security;
alter table public.org_secrets enable row level security;
alter table public.financial_forecasts enable row level security;
alter table public.financial_forecast_lines enable row level security;

-- Secrets and OAuth state: no access at all for signed-in or anonymous users.
revoke all on public.ad_platform_tokens, public.ad_oauth_states, public.org_secrets from anon, authenticated;

-- Integration data: readable with finance.read or integrations.manage.
create policy ad_connections_select on public.ad_platform_connections for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_accounts_select on public.ad_accounts for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
-- Account selection and default client: integrations.manage.
create policy ad_accounts_update on public.ad_accounts for update to authenticated
  using (public.has_permission(organization_id, 'integrations.manage'))
  with check (public.has_permission(organization_id, 'integrations.manage'));
create policy ad_external_campaigns_select on public.ad_external_campaigns for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_mappings_select on public.ad_campaign_mappings for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_mappings_insert on public.ad_campaign_mappings for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_mappings_delete on public.ad_campaign_mappings for delete to authenticated
  using (public.has_permission(organization_id, 'finance.write') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_sync_runs_select on public.ad_sync_runs for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
create policy ad_sync_logs_select on public.ad_sync_logs for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'integrations.manage'));
-- Connections, external campaigns, sync runs and logs are written by the server
-- with the service role after its own permission checks.

create policy import_batches_select on public.import_batches for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy import_batches_insert on public.import_batches for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));
create policy import_batches_update on public.import_batches for update to authenticated
  using (public.has_permission(organization_id, 'finance.write') and created_by = auth.uid())
  with check (public.has_permission(organization_id, 'finance.write'));

create policy conversion_events_select on public.conversion_events for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy conversion_events_insert on public.conversion_events for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));
create policy conversion_events_delete on public.conversion_events for delete to authenticated
  using (public.has_permission(organization_id, 'finance.write'));
create policy conversion_touchpoints_select on public.conversion_touchpoints for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy conversion_touchpoints_insert on public.conversion_touchpoints for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));

create policy attribution_settings_select on public.attribution_settings for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy attribution_settings_write on public.attribution_settings for all to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid() and public.is_org_member(organization_id));
create policy notifications_delete on public.notifications for delete to authenticated
  using (user_id = auth.uid());
create policy notification_preferences_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid() and public.is_org_member(organization_id))
  with check (user_id = auth.uid() and public.is_org_member(organization_id));

create policy alert_rules_select on public.financial_alert_rules for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy alert_rules_update on public.financial_alert_rules for update to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));
create policy financial_alerts_select on public.financial_alerts for select to authenticated
  using (public.has_permission(organization_id, 'finance.read')
    or (kind in ('sync_failure', 'token_expiring') and public.has_permission(organization_id, 'integrations.manage')));
create policy alert_delivery_select on public.alert_delivery_settings for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));

create policy forecasts_select on public.financial_forecasts for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy forecasts_insert on public.financial_forecasts for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));
create policy forecasts_delete on public.financial_forecasts for delete to authenticated
  using (public.has_permission(organization_id, 'finance.write'));
create policy forecast_lines_select on public.financial_forecast_lines for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy forecast_lines_insert on public.financial_forecast_lines for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));

-- Function grants.
do $$
declare f text;
begin
  -- Callable by signed-in users (each checks permissions or relies on RLS).
  foreach f in array array[
    'ad_performance_effective(uuid)',
    'finance_campaign_rollup(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'platform_reported_by_campaign(uuid, date, date, uuid, uuid)',
    'attribution_by_campaign(uuid, date, date, uuid, public.attribution_model, integer, integer, numeric, numeric)',
    'commit_import(uuid, public.import_kind, text, jsonb, text)',
    'mark_notifications_read(uuid, uuid[])',
    'evaluate_financial_alerts(uuid)',
    'acknowledge_financial_alert(uuid)',
    'save_forecast(uuid, jsonb, jsonb)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  -- Internal or scheduler-only.
  foreach f in array array[
    'members_with_permission(uuid, text)',
    'notify(uuid, uuid, public.notification_kind, text, text, text, text)',
    'run_scheduled_notifications(uuid)',
    'seed_alert_rules(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
