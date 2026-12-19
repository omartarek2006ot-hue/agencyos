-- =============================================================================
-- AgencyOS — Migration 0007: Financial Intelligence (Phase 3)
--
-- Three perspectives are kept apart:
--   * Campaign performance: the client's sales attributed to a campaign
--     (financial_revenues) against everything invested in it (financial_expenses).
--   * Client performance: the same, rolled up per client.
--   * MUSE's own finances: client billing (invoices / payments, migration 0003)
--     against costs MUSE itself bears (financial_expenses.paid_by = 'agency').
-- Agency fees billed to a client are never counted as campaign/ad revenue.
--
-- Money is NUMERIC everywhere. Every entry keeps its original currency and the
-- exchange rate to the organization's base currency, frozen when it was
-- recorded. Revenue and expense amounts are never overwritten: corrections and
-- refunds are appended as financial_adjustments, and entries are voided (with a
-- reason), never deleted. Every change to a financial table is written to
-- financial_audit_logs.
--
-- Platform-reported delivery data (ad_performance_daily) is stored as reported
-- and is never mixed into revenue. Phase 5 adds API connections, account and
-- campaign mappings, forecasts and attribution models on top of these tables.
-- =============================================================================

create type public.revenue_source as enum ('client_reported', 'ecommerce_store', 'pos_system', 'crm', 'bank_statement', 'other');
create type public.attribution_status as enum ('attributed', 'partially_attributed', 'unattributed');
create type public.verification_status as enum ('unverified', 'verified', 'disputed');
create type public.expense_category as enum (
  'advertising', 'photography', 'videography', 'graphic_design', 'editing',
  'influencers', 'agency_fees', 'production', 'transportation', 'other'
);
create type public.expense_payment_status as enum ('unpaid', 'partially_paid', 'paid');
create type public.expense_bearer as enum ('client', 'agency');
create type public.ad_platform as enum ('meta', 'google', 'tiktok', 'snapchat', 'linkedin', 'x', 'other');
create type public.adjustment_kind as enum ('correction', 'refund');

-- ---------------------------------------------------------------------------
-- Financial audit trail (append-only; written only by triggers)
-- ---------------------------------------------------------------------------
create table public.financial_audit_logs (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  table_name       text not null,
  record_id        uuid,
  action           text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id         uuid references public.profiles(id) on delete set null,
  changed_fields   text[],
  old_data         jsonb,
  new_data         jsonb,
  created_at       timestamptz not null default now()
);
create index financial_audit_logs_org_idx on public.financial_audit_logs(organization_id, created_at desc);
create index financial_audit_logs_record_idx on public.financial_audit_logs(record_id);

create or replace function public.financial_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changed text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from v_old -> n.key and n.key not in ('updated_at');
    if v_changed is null then return new; end if;
  end if;
  insert into public.financial_audit_logs (organization_id, table_name, record_id, action, actor_id, changed_fields, old_data, new_data)
  values ((v_row->>'organization_id')::uuid, tg_table_name, (v_row->>'id')::uuid, tg_op, auth.uid(), v_changed, v_old, v_new);
  return coalesce(new, old);
end $$;

create or replace function public.financial_audit_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'The financial audit log cannot be modified' using errcode = '55000';
end $$;
create trigger financial_audit_logs_immutable before update or delete on public.financial_audit_logs
  for each row execute function public.financial_audit_immutable();

-- Billing tables from Phase 1 join the financial audit trail.
create trigger invoices_financial_audit after insert or update or delete on public.invoices
  for each row execute function public.financial_audit();
create trigger invoice_items_financial_audit after insert or update or delete on public.invoice_items
  for each row execute function public.financial_audit();
create trigger payments_financial_audit after insert or update or delete on public.payments
  for each row execute function public.financial_audit();

-- ---------------------------------------------------------------------------
-- Currency rates: 1 unit of `currency` = rate_to_base units of base currency,
-- effective from effective_date until the next rate.
-- ---------------------------------------------------------------------------
create table public.currency_rates (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  currency         char(3) not null references public.currencies(code),
  rate_to_base     numeric(18,8) not null check (rate_to_base > 0),
  effective_date   date not null,
  source           text not null default 'manual' check (length(source) between 1 and 80),
  notes            text check (notes is null or length(notes) <= 500),
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (organization_id, currency, effective_date)
);
create index currency_rates_lookup_idx on public.currency_rates(organization_id, currency, effective_date desc);

create or replace function public.currency_rates_guard()
returns trigger language plpgsql as $$
begin
  if new.currency = (select base_currency from public.organizations where id = new.organization_id) then
    raise exception 'The base currency always has a rate of 1' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger currency_rates_guard before insert or update on public.currency_rates
  for each row execute function public.currency_rates_guard();
create trigger currency_rates_financial_audit after insert or update or delete on public.currency_rates
  for each row execute function public.financial_audit();

/** Rate to base for a currency on a date: 1 for the base currency, else the latest rate on or before the date. */
create or replace function public.resolve_exchange_rate(p_org uuid, p_currency char(3), p_date date)
returns numeric language sql stable security invoker set search_path = public as $$
  select case
    when p_currency = (select base_currency from public.organizations where id = p_org) then 1::numeric
    else (select r.rate_to_base from public.currency_rates r
          where r.organization_id = p_org and r.currency = p_currency and r.effective_date <= p_date
          order by r.effective_date desc limit 1)
  end
$$;
grant execute on function public.resolve_exchange_rate(uuid, char, date) to authenticated;

/** Shared BEFORE INSERT helper: fills exchange_rate (frozen from then on). */
create or replace function public.fin_require_rate(p_org uuid, p_currency char(3), p_date date, p_given numeric)
returns numeric language plpgsql stable set search_path = public as $$
declare
  v_base char(3);
  v_rate numeric;
begin
  select base_currency into v_base from public.organizations where id = p_org;
  if p_currency = v_base then return 1; end if;
  if p_given is not null then return p_given; end if;
  v_rate := public.resolve_exchange_rate(p_org, p_currency, p_date);
  if v_rate is null then
    raise exception 'No % exchange rate on or before % — add one under Currency rates first', p_currency, to_char(p_date, 'YYYY-MM-DD')
      using errcode = '22023';
  end if;
  return v_rate;
end $$;

-- The base currency cannot change once money has been recorded in it.
create or replace function public.organizations_lock_base_currency()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.base_currency is distinct from old.base_currency and (
       exists (select 1 from public.invoices where organization_id = old.id)
    or exists (select 1 from public.financial_revenues where organization_id = old.id)
    or exists (select 1 from public.financial_expenses where organization_id = old.id)) then
    raise exception 'The base currency cannot be changed after financial records exist' using errcode = '55000';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Client financial profiles (billing defaults)
-- ---------------------------------------------------------------------------
create table public.financial_profiles (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references public.organizations(id) on delete cascade,
  client_id                uuid not null unique references public.clients(id) on delete cascade,
  billing_currency         char(3) references public.currencies(code),
  payment_terms_days       integer not null default 30 check (payment_terms_days between 0 and 365),
  default_tax_rate         numeric(6,3) not null default 0 check (default_tax_rate between 0 and 100),
  tax_registration_number  text check (tax_registration_number is null or length(tax_registration_number) <= 60),
  billing_email            text check (billing_email is null or billing_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  billing_address          text check (billing_address is null or length(billing_address) <= 500),
  notes                    text check (notes is null or length(notes) <= 2000),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create trigger financial_profiles_updated_at before update on public.financial_profiles
  for each row execute function public.set_updated_at();
create trigger financial_profiles_same_org before insert or update of client_id, organization_id on public.financial_profiles
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger financial_profiles_financial_audit after insert or update or delete on public.financial_profiles
  for each row execute function public.financial_audit();

-- ---------------------------------------------------------------------------
-- Campaign references: a campaign must be a project of kind 'campaign' that
-- belongs to the same client and organization.
-- ---------------------------------------------------------------------------
create or replace function public.fin_check_campaign(p_org uuid, p_client uuid, p_campaign uuid)
returns void language plpgsql stable set search_path = public as $$
declare
  v public.projects%rowtype;
begin
  if p_campaign is null then return; end if;
  select * into v from public.projects where id = p_campaign;
  if v.id is null or v.organization_id <> p_org then
    raise exception 'campaign does not belong to this organization' using errcode = '23503';
  end if;
  if v.kind <> 'campaign' then
    raise exception 'Financial entries can only be linked to campaigns' using errcode = '22023';
  end if;
  if p_client is not null and v.client_id <> p_client then
    raise exception 'The campaign belongs to a different client' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Campaign budgets: expected values (the plan) per campaign.
-- ---------------------------------------------------------------------------
create table public.campaign_budgets (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  campaign_id           uuid not null unique references public.projects(id) on delete cascade,
  currency              char(3) not null references public.currencies(code),
  exchange_rate         numeric(18,8) not null check (exchange_rate > 0),
  approved_budget       numeric(14,2) not null default 0 check (approved_budget >= 0),
  expected_revenue      numeric(14,2) not null default 0 check (expected_revenue >= 0),
  expected_ad_spend     numeric(14,2) not null default 0 check (expected_ad_spend >= 0),
  expected_production   numeric(14,2) not null default 0 check (expected_production >= 0),
  expected_influencer   numeric(14,2) not null default 0 check (expected_influencer >= 0),
  expected_agency_fees  numeric(14,2) not null default 0 check (expected_agency_fees >= 0),
  expected_other        numeric(14,2) not null default 0 check (expected_other >= 0),
  notes                 text check (notes is null or length(notes) <= 2000),
  updated_by            uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create or replace function public.campaign_budgets_before()
returns trigger language plpgsql set search_path = public as $$
begin
  perform public.fin_check_campaign(new.organization_id, null, new.campaign_id);
  if tg_op = 'INSERT' or new.currency is distinct from old.currency then
    new.exchange_rate := public.fin_require_rate(new.organization_id, new.currency, current_date, null);
  else
    new.exchange_rate := old.exchange_rate;
  end if;
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger campaign_budgets_before before insert or update on public.campaign_budgets
  for each row execute function public.campaign_budgets_before();
create trigger campaign_budgets_updated_at before update on public.campaign_budgets
  for each row execute function public.set_updated_at();
create trigger campaign_budgets_financial_audit after insert or update or delete on public.campaign_budgets
  for each row execute function public.financial_audit();

-- ---------------------------------------------------------------------------
-- Revenue: the client's business revenue attributed to campaigns.
-- ---------------------------------------------------------------------------
create table public.financial_revenues (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations(id) on delete cascade,
  client_id            uuid not null references public.clients(id) on delete restrict,
  campaign_id          uuid references public.projects(id) on delete restrict,
  revenue_date         date not null,
  amount               numeric(14,2) not null check (amount > 0),
  refund_amount        numeric(14,2) not null default 0 check (refund_amount >= 0),
  adjustment_total     numeric(14,2) not null default 0,   -- sum of correction adjustments
  refund_adjustments   numeric(14,2) not null default 0,   -- sum of later refunds
  currency             char(3) not null references public.currencies(code),
  exchange_rate        numeric(18,8) not null check (exchange_rate > 0),
  gross_amount         numeric(14,2) generated always as (amount + adjustment_total) stored,
  refunds_total        numeric(14,2) generated always as (refund_amount + refund_adjustments) stored,
  net_amount           numeric(14,2) generated always as (amount + adjustment_total - refund_amount - refund_adjustments) stored,
  gross_base           numeric(16,2) generated always as (round((amount + adjustment_total) * exchange_rate, 2)) stored,
  refunds_base         numeric(16,2) generated always as (round((refund_amount + refund_adjustments) * exchange_rate, 2)) stored,
  net_base             numeric(16,2) generated always as (round((amount + adjustment_total) * exchange_rate, 2)
                                                         - round((refund_amount + refund_adjustments) * exchange_rate, 2)) stored,
  source               public.revenue_source not null default 'client_reported',
  attribution_status   public.attribution_status not null default 'unattributed',
  ad_platform          public.ad_platform,
  order_reference      text check (order_reference is null or length(trim(order_reference)) between 1 and 120),
  orders_count         integer check (orders_count is null or orders_count >= 0),
  new_customers        integer check (new_customers is null or new_customers >= 0),
  verification_status  public.verification_status not null default 'unverified',
  verified_by          uuid references public.profiles(id) on delete set null,
  verified_at          timestamptz,
  description          text check (description is null or length(description) <= 500),
  voided_at            timestamptz,
  void_reason          text,
  voided_by            uuid references public.profiles(id) on delete set null,
  created_by           uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (amount + adjustment_total >= 0),
  check (refund_amount + refund_adjustments <= amount + adjustment_total),
  check ((voided_at is null) = (void_reason is null))
);
create index financial_revenues_org_date_idx on public.financial_revenues(organization_id, revenue_date);
create index financial_revenues_campaign_idx on public.financial_revenues(campaign_id);
create index financial_revenues_client_idx on public.financial_revenues(client_id);
-- Duplicate prevention: one live entry per client order reference.
create unique index financial_revenues_order_ref_uidx on public.financial_revenues(organization_id, client_id, lower(trim(order_reference)))
  where order_reference is not null and voided_at is null;

-- ---------------------------------------------------------------------------
-- Expenses: campaign investment and MUSE's own costs.
--   client_id null  -> MUSE internal expense (must be borne by the agency)
--   paid_by         -> who bears the cost (client investment vs MUSE cost)
-- ---------------------------------------------------------------------------
create table public.financial_expenses (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  client_id         uuid references public.clients(id) on delete restrict,
  campaign_id       uuid references public.projects(id) on delete restrict,
  category          public.expense_category not null,
  expense_date      date not null,
  amount            numeric(14,2) not null check (amount > 0),
  adjustment_total  numeric(14,2) not null default 0,
  currency          char(3) not null references public.currencies(code),
  exchange_rate     numeric(18,8) not null check (exchange_rate > 0),
  net_amount        numeric(14,2) generated always as (amount + adjustment_total) stored,
  amount_base       numeric(16,2) generated always as (round((amount + adjustment_total) * exchange_rate, 2)) stored,
  description       text not null check (length(trim(description)) between 1 and 500),
  vendor            text check (vendor is null or length(vendor) <= 160),
  paid_by           public.expense_bearer not null default 'client',
  payment_status    public.expense_payment_status not null default 'unpaid',
  payment_method    public.payment_method,
  ad_platform       public.ad_platform,
  receipt_path      text,
  receipt_name      text check (receipt_name is null or length(receipt_name) <= 255),
  voided_at         timestamptz,
  void_reason       text,
  voided_by         uuid references public.profiles(id) on delete set null,
  created_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (amount + adjustment_total >= 0),
  check (client_id is not null or paid_by = 'agency'),
  check (campaign_id is null or client_id is not null),
  check (ad_platform is null or category = 'advertising'),
  check ((voided_at is null) = (void_reason is null)),
  check ((receipt_path is null) = (receipt_name is null))
);
create index financial_expenses_org_date_idx on public.financial_expenses(organization_id, expense_date);
create index financial_expenses_campaign_idx on public.financial_expenses(campaign_id);
create index financial_expenses_client_idx on public.financial_expenses(client_id);

create trigger organizations_lock_base_currency before update of base_currency on public.organizations
  for each row execute function public.organizations_lock_base_currency();

-- Shared entry guards ---------------------------------------------------------
create or replace function public.fin_entries_before_insert()
returns trigger language plpgsql set search_path = public as $$
declare
  v_date date := case tg_table_name when 'financial_revenues' then (to_jsonb(new)->>'revenue_date')::date
                                    else (to_jsonb(new)->>'expense_date')::date end;
begin
  if new.client_id is not null and not exists (select 1 from public.clients where id = new.client_id and organization_id = new.organization_id) then
    raise exception 'clients does not belong to this organization' using errcode = '23503';
  end if;
  perform public.fin_check_campaign(new.organization_id, new.client_id, new.campaign_id);
  new.exchange_rate := public.fin_require_rate(new.organization_id, new.currency, v_date, new.exchange_rate);
  new.adjustment_total := 0;
  new.voided_at := null; new.void_reason := null; new.voided_by := null;
  new.created_by := coalesce(auth.uid(), new.created_by);  -- seeds / service role may name the author
  if tg_table_name = 'financial_revenues' then
    new.refund_adjustments := 0;
    if new.verification_status <> 'unverified' then
      new.verified_by := auth.uid(); new.verified_at := now();
    else
      new.verified_by := null; new.verified_at := null;
    end if;
  end if;
  return new;
end $$;

-- Amounts, currency, rate, date, client, campaign and category are locked once
-- recorded. Classification fields stay editable (and audited).
create or replace function public.fin_entries_before_update()
returns trigger language plpgsql set search_path = public as $$
declare
  v_editable text[];
  v_generated text[] := array['gross_amount', 'refunds_total', 'net_amount', 'gross_base', 'refunds_base', 'net_base', 'amount_base'];
begin
  if current_setting('aos.internal_recalc', true) = 'on' then
    return new;
  end if;
  if old.voided_at is not null then
    raise exception 'Voided entries cannot be changed' using errcode = '55000';
  end if;
  if tg_table_name = 'financial_revenues' then
    v_editable := array['source', 'attribution_status', 'ad_platform', 'order_reference', 'orders_count', 'new_customers',
                        'verification_status', 'verified_by', 'verified_at', 'description'];
  else
    v_editable := array['description', 'vendor', 'paid_by', 'payment_status', 'payment_method', 'ad_platform', 'receipt_path', 'receipt_name'];
  end if;
  v_editable := v_editable || array['voided_at', 'void_reason', 'voided_by', 'updated_at'] || v_generated;
  if (to_jsonb(new) - v_editable) <> (to_jsonb(old) - v_editable) then
    raise exception 'Amounts, dates, currency and links cannot be edited. Add an adjustment, or void the entry and record it again.'
      using errcode = '55000';
  end if;
  if new.voided_at is not null then
    new.voided_by := coalesce(auth.uid(), new.voided_by);
  else
    new.voided_by := null;
  end if;
  if tg_table_name = 'financial_revenues' then
    if (to_jsonb(new)->>'verification_status') is distinct from (to_jsonb(old)->>'verification_status') then
      if (to_jsonb(new)->>'verification_status') = 'unverified' then
        new := jsonb_populate_record(new, jsonb_build_object('verified_by', null, 'verified_at', null));
      else
        new := jsonb_populate_record(new, jsonb_build_object('verified_by', auth.uid(), 'verified_at', now()));
      end if;
    else
      new := jsonb_populate_record(new, jsonb_build_object('verified_by', to_jsonb(old)->'verified_by', 'verified_at', to_jsonb(old)->'verified_at'));
    end if;
  end if;
  return new;
end $$;

create or replace function public.fin_entries_no_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Financial entries cannot be deleted; void them instead' using errcode = '55000';
end $$;

create trigger financial_revenues_before_insert before insert on public.financial_revenues
  for each row execute function public.fin_entries_before_insert();
create trigger financial_revenues_before_update before update on public.financial_revenues
  for each row execute function public.fin_entries_before_update();
create trigger financial_revenues_no_delete before delete on public.financial_revenues
  for each row execute function public.fin_entries_no_delete();
create trigger financial_revenues_updated_at before update on public.financial_revenues
  for each row execute function public.set_updated_at();
create trigger financial_revenues_financial_audit after insert or update or delete on public.financial_revenues
  for each row execute function public.financial_audit();
create trigger financial_revenues_activity after insert or update on public.financial_revenues
  for each row execute function public.audit_row_change('revenue', 'description');

create trigger financial_expenses_before_insert before insert on public.financial_expenses
  for each row execute function public.fin_entries_before_insert();
create trigger financial_expenses_before_update before update on public.financial_expenses
  for each row execute function public.fin_entries_before_update();
create trigger financial_expenses_no_delete before delete on public.financial_expenses
  for each row execute function public.fin_entries_no_delete();
create trigger financial_expenses_updated_at before update on public.financial_expenses
  for each row execute function public.set_updated_at();
create trigger financial_expenses_financial_audit after insert or update or delete on public.financial_expenses
  for each row execute function public.financial_audit();
create trigger financial_expenses_activity after insert or update on public.financial_expenses
  for each row execute function public.audit_row_change('expense', 'description');

-- ---------------------------------------------------------------------------
-- Adjustments: appended corrections and refunds (never edited or deleted).
-- amount_delta is in the entry's own currency; corrections may be negative,
-- refunds are positive amounts refunded.
-- ---------------------------------------------------------------------------
create table public.financial_adjustments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  revenue_id       uuid references public.financial_revenues(id) on delete restrict,
  expense_id       uuid references public.financial_expenses(id) on delete restrict,
  kind             public.adjustment_kind not null,
  amount_delta     numeric(14,2) not null check (amount_delta <> 0),
  adjustment_date  date not null default current_date,
  reason           text not null check (length(trim(reason)) between 3 and 500),
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  check ((revenue_id is null) <> (expense_id is null)),
  check (kind = 'correction' or (revenue_id is not null and amount_delta > 0))
);
create index financial_adjustments_revenue_idx on public.financial_adjustments(revenue_id);
create index financial_adjustments_expense_idx on public.financial_adjustments(expense_id);

create or replace function public.financial_adjustments_apply()
returns trigger language plpgsql set search_path = public as $$
declare
  r public.financial_revenues%rowtype;
  e public.financial_expenses%rowtype;
begin
  new.created_by := coalesce(auth.uid(), new.created_by);
  if new.revenue_id is not null then
    select * into r from public.financial_revenues where id = new.revenue_id for update;
    if r.id is null or r.organization_id <> new.organization_id then
      raise exception 'financial_revenues does not belong to this organization' using errcode = '23503';
    end if;
    if r.voided_at is not null then
      raise exception 'Voided entries cannot be adjusted' using errcode = '55000';
    end if;
    if new.kind = 'refund' then
      if r.refunds_total + new.amount_delta > r.gross_amount then
        raise exception 'Refunds cannot exceed the revenue amount (% % remaining)', (r.gross_amount - r.refunds_total), r.currency using errcode = '22023';
      end if;
    elsif r.gross_amount + new.amount_delta < r.refunds_total then
      raise exception 'This correction would make the revenue smaller than its refunds' using errcode = '22023';
    end if;
    perform set_config('aos.internal_recalc', 'on', true);
    update public.financial_revenues set
      adjustment_total = adjustment_total + case when new.kind = 'correction' then new.amount_delta else 0 end,
      refund_adjustments = refund_adjustments + case when new.kind = 'refund' then new.amount_delta else 0 end
    where id = r.id;
    perform set_config('aos.internal_recalc', 'off', true);
  else
    select * into e from public.financial_expenses where id = new.expense_id for update;
    if e.id is null or e.organization_id <> new.organization_id then
      raise exception 'financial_expenses does not belong to this organization' using errcode = '23503';
    end if;
    if e.voided_at is not null then
      raise exception 'Voided entries cannot be adjusted' using errcode = '55000';
    end if;
    if e.net_amount + new.amount_delta < 0 then
      raise exception 'This correction would make the expense negative' using errcode = '22023';
    end if;
    perform set_config('aos.internal_recalc', 'on', true);
    update public.financial_expenses set adjustment_total = adjustment_total + new.amount_delta where id = e.id;
    perform set_config('aos.internal_recalc', 'off', true);
  end if;
  return new;
end $$;
create trigger financial_adjustments_apply before insert on public.financial_adjustments
  for each row execute function public.financial_adjustments_apply();

create or replace function public.financial_adjustments_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Adjustments cannot be changed or deleted; add a new adjustment instead' using errcode = '55000';
end $$;
create trigger financial_adjustments_immutable before update or delete on public.financial_adjustments
  for each row execute function public.financial_adjustments_immutable();
create trigger financial_adjustments_financial_audit after insert on public.financial_adjustments
  for each row execute function public.financial_audit();

-- ---------------------------------------------------------------------------
-- Platform-reported delivery data (manual entry now; API sync in Phase 5).
-- Stored exactly as reported and kept apart from verified revenue.
-- ---------------------------------------------------------------------------
create table public.ad_performance_daily (
  id                         uuid primary key default gen_random_uuid(),
  organization_id            uuid not null references public.organizations(id) on delete cascade,
  campaign_id                uuid not null references public.projects(id) on delete cascade,
  client_id                  uuid not null references public.clients(id) on delete cascade,
  platform                   public.ad_platform not null,
  performance_date           date not null,
  source                     text not null default 'manual' check (source in ('manual', 'import', 'api')),
  external_campaign_id       text check (external_campaign_id is null or length(external_campaign_id) <= 120),
  impressions                bigint not null default 0 check (impressions >= 0),
  reach                      bigint check (reach is null or reach >= 0),
  clicks                     bigint not null default 0 check (clicks >= 0),
  conversions                numeric(14,2) not null default 0 check (conversions >= 0),
  leads                      integer not null default 0 check (leads >= 0),
  reported_spend             numeric(14,2) not null default 0 check (reported_spend >= 0),
  reported_conversion_value  numeric(14,2) check (reported_conversion_value is null or reported_conversion_value >= 0),
  reported_roas              numeric(12,4) check (reported_roas is null or reported_roas >= 0),
  currency                   char(3) not null references public.currencies(code),
  exchange_rate              numeric(18,8) not null check (exchange_rate > 0),
  reported_spend_base        numeric(16,2) generated always as (round(reported_spend * exchange_rate, 2)) stored,
  notes                      text check (notes is null or length(notes) <= 500),
  created_by                 uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  check (clicks <= impressions or impressions = 0)
);
create unique index ad_performance_daily_uidx on public.ad_performance_daily
  (campaign_id, platform, performance_date, coalesce(external_campaign_id, ''));
create index ad_performance_daily_org_date_idx on public.ad_performance_daily(organization_id, performance_date);

create or replace function public.ad_performance_before()
returns trigger language plpgsql set search_path = public as $$
declare
  v_client uuid;
begin
  perform public.fin_check_campaign(new.organization_id, null, new.campaign_id);
  select client_id into v_client from public.projects where id = new.campaign_id;
  new.client_id := v_client;
  if tg_op = 'INSERT' or new.currency is distinct from old.currency or new.performance_date is distinct from old.performance_date then
    new.exchange_rate := public.fin_require_rate(new.organization_id, new.currency, new.performance_date, null);
  end if;
  return new;
end $$;
create trigger ad_performance_before before insert or update on public.ad_performance_daily
  for each row execute function public.ad_performance_before();
create trigger ad_performance_updated_at before update on public.ad_performance_daily
  for each row execute function public.set_updated_at();
create trigger ad_performance_financial_audit after insert or update or delete on public.ad_performance_daily
  for each row execute function public.financial_audit();

-- Activity feed: financial entries are visible only with finance.read.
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

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.financial_audit_logs enable row level security;
alter table public.currency_rates enable row level security;
alter table public.financial_profiles enable row level security;
alter table public.campaign_budgets enable row level security;
alter table public.financial_revenues enable row level security;
alter table public.financial_expenses enable row level security;
alter table public.financial_adjustments enable row level security;
alter table public.ad_performance_daily enable row level security;

create policy financial_audit_select on public.financial_audit_logs for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') and public.has_permission(organization_id, 'audit.read'));

-- Rates are needed by anyone who records money (finance or invoicing).
create policy currency_rates_select on public.currency_rates for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'invoices.read'));
create policy currency_rates_write on public.currency_rates for all to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy financial_profiles_select on public.financial_profiles for select to authenticated
  using (public.has_permission(organization_id, 'finance.read') or public.has_permission(organization_id, 'invoices.read'));
create policy financial_profiles_write on public.financial_profiles for all to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy campaign_budgets_select on public.campaign_budgets for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy campaign_budgets_write on public.campaign_budgets for all to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy financial_revenues_select on public.financial_revenues for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy financial_revenues_insert on public.financial_revenues for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));
create policy financial_revenues_update on public.financial_revenues for update to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy financial_expenses_select on public.financial_expenses for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy financial_expenses_insert on public.financial_expenses for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));
create policy financial_expenses_update on public.financial_expenses for update to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

create policy financial_adjustments_select on public.financial_adjustments for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy financial_adjustments_insert on public.financial_adjustments for insert to authenticated
  with check (public.has_permission(organization_id, 'finance.write'));

create policy ad_performance_select on public.ad_performance_daily for select to authenticated
  using (public.has_permission(organization_id, 'finance.read'));
create policy ad_performance_write on public.ad_performance_daily for all to authenticated
  using (public.has_permission(organization_id, 'finance.write'))
  with check (public.has_permission(organization_id, 'finance.write'));

-- ---------------------------------------------------------------------------
-- Receipts (private bucket): {org}/expenses/{random}/{file}
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "receipts read" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[2] = 'expenses'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'finance.read'));
create policy "receipts insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[2] = 'expenses'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'finance.write'));
create policy "receipts delete" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[2] = 'expenses'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'finance.write'));

-- ---------------------------------------------------------------------------
-- Aggregates. SECURITY INVOKER: RLS decides what each caller can see.
-- All money is returned as text in the base currency; ratios are computed by
-- the TypeScript calculation engine (src/lib/finance/calc.ts) with decimal.js.
--
-- Filters: date range on the entry date, client, campaign, platform (only
-- entries tagged with that platform), original currency.
-- ---------------------------------------------------------------------------
create or replace function public.fin_revenue_rows(
  p_org uuid, p_from date, p_to date, p_client uuid, p_campaign uuid, p_platform public.ad_platform, p_currency char(3))
returns setof public.financial_revenues language sql stable security invoker set search_path = public as $$
  select * from public.financial_revenues r
  where r.organization_id = p_org and r.voided_at is null
    and (p_from is null or r.revenue_date >= p_from) and (p_to is null or r.revenue_date <= p_to)
    and (p_client is null or r.client_id = p_client) and (p_campaign is null or r.campaign_id = p_campaign)
    and (p_platform is null or r.ad_platform = p_platform) and (p_currency is null or r.currency = p_currency)
$$;

create or replace function public.fin_expense_rows(
  p_org uuid, p_from date, p_to date, p_client uuid, p_campaign uuid, p_platform public.ad_platform, p_currency char(3))
returns setof public.financial_expenses language sql stable security invoker set search_path = public as $$
  select * from public.financial_expenses e
  where e.organization_id = p_org and e.voided_at is null
    and (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
    and (p_client is null or e.client_id = p_client) and (p_campaign is null or e.campaign_id = p_campaign)
    and (p_platform is null or e.ad_platform = p_platform) and (p_currency is null or e.currency = p_currency)
$$;

/** Per-campaign actuals, plan and delivery data. */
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
    from public.ad_performance_daily a
    where a.organization_id = p_org
      and (p_from is null or a.performance_date >= p_from) and (p_to is null or a.performance_date <= p_to)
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

/** Monthly series in the base currency. */
create or replace function public.finance_monthly_trend(
  p_org uuid, p_from date, p_to date, p_client uuid default null, p_campaign uuid default null,
  p_platform public.ad_platform default null, p_currency char(3) default null)
returns table (period text, net_revenue text, ad_spend text, total_costs text, agency_invoiced text, collected text)
language sql stable security invoker set search_path = public as $$
  with m as (
    select to_char(d, 'YYYY-MM') as month
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') d
  ), rev as (
    select to_char(revenue_date, 'YYYY-MM') as month, sum(net_base) v
    from public.fin_revenue_rows(p_org, p_from, p_to, p_client, p_campaign, p_platform, p_currency)
    where campaign_id is not null group by 1
  ), exp as (
    select to_char(expense_date, 'YYYY-MM') as month,
      sum(amount_base) filter (where category = 'advertising') ad, sum(amount_base) total
    from public.fin_expense_rows(p_org, p_from, p_to, p_client, p_campaign, p_platform, p_currency)
    where campaign_id is not null group by 1
  ), inv as (
    select to_char(issue_date, 'YYYY-MM') as month, sum(total_base) v
    from public.invoices
    where organization_id = p_org and status not in ('draft', 'cancelled')
      and issue_date between p_from and p_to
      and (p_client is null or client_id = p_client) and (p_campaign is null or project_id = p_campaign)
      and (p_currency is null or currency = p_currency) and p_platform is null
    group by 1
  ), pay as (
    select to_char(p.paid_at, 'YYYY-MM') as month, sum(p.amount_base) v
    from public.payments p join public.invoices i on i.id = p.invoice_id
    where p.organization_id = p_org and p.voided_at is null and p.paid_at between p_from and p_to
      and (p_client is null or p.client_id = p_client) and (p_campaign is null or i.project_id = p_campaign)
      and (p_currency is null or p.currency = p_currency) and p_platform is null
    group by 1
  )
  select m.month as period, coalesce(rev.v, 0)::text, coalesce(exp.ad, 0)::text, coalesce(exp.total, 0)::text,
    coalesce(inv.v, 0)::text, coalesce(pay.v, 0)::text
  from m left join rev using (month) left join exp using (month) left join inv using (month) left join pay using (month)
  order by m.month
$$;

/** Expense totals per category (campaign, client and internal), in the base currency. */
create or replace function public.finance_expense_breakdown(
  p_org uuid, p_from date default null, p_to date default null, p_client uuid default null, p_campaign uuid default null,
  p_platform public.ad_platform default null, p_currency char(3) default null)
returns table (category public.expense_category, scope text, paid_by public.expense_bearer, amount text, entries bigint)
language sql stable security invoker set search_path = public as $$
  select e.category,
    case when e.campaign_id is not null then 'campaign' when e.client_id is not null then 'client' else 'internal' end,
    e.paid_by, sum(e.amount_base)::text, count(*)
  from public.fin_expense_rows(p_org, p_from, p_to, p_client, p_campaign, p_platform, p_currency) e
  group by 1, 2, 3 order by 1, 2, 3
$$;

/**
 * MUSE's own position: client billing vs costs MUSE bears. Invoice figures are
 * only visible with invoices.read (RLS); expense figures with finance.read.
 */
create or replace function public.finance_agency_summary(
  p_org uuid, p_from date, p_to date, p_client uuid default null, p_currency char(3) default null)
returns jsonb language sql stable security invoker set search_path = public as $$
  with inv as (
    select * from public.invoices
    where organization_id = p_org and status not in ('draft', 'cancelled')
      and (p_client is null or client_id = p_client) and (p_currency is null or currency = p_currency)
  ), exp as (
    select * from public.fin_expense_rows(p_org, p_from, p_to, p_client, null, null, p_currency) where paid_by = 'agency'
  )
  select jsonb_build_object(
    'invoiced',          (select coalesce(sum(total_base), 0)::text from inv where issue_date between p_from and p_to),
    'collected',         (select coalesce(sum(p.amount_base), 0)::text from public.payments p
                          where p.organization_id = p_org and p.voided_at is null and p.paid_at between p_from and p_to
                            and (p_client is null or p.client_id = p_client) and (p_currency is null or p.currency = p_currency)),
    'outstanding',       (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from inv where status in ('sent', 'partially_paid', 'overdue')),
    'outstanding_count', (select count(*) from inv where status in ('sent', 'partially_paid', 'overdue')),
    'overdue',           (select coalesce(sum(round(balance_due * exchange_rate, 2)), 0)::text from inv where status = 'overdue'),
    'overdue_count',     (select count(*) from inv where status = 'overdue'),
    'agency_expenses',   (select coalesce(sum(amount_base), 0)::text from exp),
    'internal_expenses', (select coalesce(sum(amount_base), 0)::text from exp where client_id is null),
    'unpaid_expenses',   (select coalesce(sum(amount_base), 0)::text from public.fin_expense_rows(p_org, null, null, p_client, null, null, p_currency) where payment_status <> 'paid'),
    'all_expenses',      (select coalesce(sum(amount_base), 0)::text from public.fin_expense_rows(p_org, p_from, p_to, p_client, null, null, p_currency))
  )
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'fin_revenue_rows(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'fin_expense_rows(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'finance_campaign_rollup(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'finance_monthly_trend(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'finance_expense_breakdown(uuid, date, date, uuid, uuid, public.ad_platform, char)',
    'finance_agency_summary(uuid, date, date, uuid, char)',
    'resolve_exchange_rate(uuid, char, date)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
