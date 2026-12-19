-- =============================================================================
-- AgencyOS — Phase 3 financial intelligence tests (migration 0007): rates,
-- revenue/expense locking, adjustments, duplicates, rollups, budgets, ad
-- performance, audit trail, RLS and receipt storage.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/financial_phase3.test.sql
-- Runs in a transaction that is rolled back. Needs the Supabase storage schema.
-- =============================================================================
begin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

create or replace function pg_temp.expect(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Runs `stmt` and asserts it fails with SQLSTATE `code`.
create or replace function pg_temp.expect_error(stmt text, code text, msg text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAILED: % (statement succeeded)', msg;
exception
  when raise_exception then raise;
  when others then
    if sqlstate <> code then
      raise exception 'FAILED: % (expected %, got %: %)', msg, code, sqlstate, sqlerrm;
    end if;
    raise notice 'ok - %', msg;
end $$;

-- Fixtures ---------------------------------------------------------------------
-- e1 owner · e2 operations manager (finance.read only) · e3 designer (no finance)
-- e4 finance manager · e6 outsider (other organization)
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, 'p3-' || n || '@phase3.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 6) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select set_config('t.org', public.create_organization('Phase 3 (test)', 'p3-test', 'EGP', null)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e6');
select set_config('t.other', public.create_organization('Other P3 (test)', 'p3-test-other', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.organization_members (organization_id, user_id, role, status)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e2', 'operations_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e3', 'designer', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e4', 'finance_manager', 'active');
insert into public.clients (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000000f1', current_setting('t.org')::uuid, 'P3 Client'),
  ('00000000-0000-0000-0000-0000000000f4', current_setting('t.org')::uuid, 'P3 Other Client');
insert into public.clients (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000000f9', current_setting('t.other')::uuid, 'Foreign Client');
insert into public.projects (id, organization_id, client_id, name, kind) values
  ('00000000-0000-0000-0000-0000000000f2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'P3 Campaign', 'campaign'),
  ('00000000-0000-0000-0000-0000000000f3', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'P3 Project', 'project'),
  ('00000000-0000-0000-0000-0000000000f5', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f4', 'Other Campaign', 'campaign');

-- Permissions ------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '2026-11-01', 100, 'EGP')$$, '42501',
  'without finance.write, revenue cannot be recorded');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_error($$insert into public.financial_expenses (organization_id, client_id, category, expense_date, amount, currency, description)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'advertising', '2026-11-01', 100, 'EGP', 'x')$$, '42501',
  'finance.read alone cannot record expenses');
select pg_temp.expect_error($$insert into public.currency_rates (organization_id, currency, rate_to_base, effective_date)
  values (current_setting('t.org')::uuid, 'USD', 50, '2026-01-01')$$, '42501',
  'finance.read alone cannot add currency rates');

-- Currency rates -----------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect_error($$insert into public.currency_rates (organization_id, currency, rate_to_base, effective_date)
  values (current_setting('t.org')::uuid, 'EGP', 1, '2026-01-01')$$, '22023', 'the base currency cannot be given a rate');
insert into public.currency_rates (organization_id, currency, rate_to_base, effective_date) values
  (current_setting('t.org')::uuid, 'USD', 48.5, '2026-10-01'),
  (current_setting('t.org')::uuid, 'USD', 50.25, '2026-11-15');
select pg_temp.expect(public.resolve_exchange_rate(current_setting('t.org')::uuid, 'USD', '2026-11-01') = 48.5
  and public.resolve_exchange_rate(current_setting('t.org')::uuid, 'USD', '2026-12-01') = 50.25
  and public.resolve_exchange_rate(current_setting('t.org')::uuid, 'EGP', '2020-01-01') = 1
  and public.resolve_exchange_rate(current_setting('t.org')::uuid, 'USD', '2026-09-01') is null,
  'resolve_exchange_rate picks the latest rate on or before the date');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '2026-09-01', 100, 'USD')$$, '22023',
  'entries in a currency with no rate for their date are refused');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '2026-09-01', 100, 'GBP')$$, '22023',
  'entries in a currency with no rate at all are refused');

-- Revenue ------------------------------------------------------------------------
insert into public.financial_revenues (id, organization_id, client_id, campaign_id, revenue_date, amount, refund_amount, currency,
  source, attribution_status, ad_platform, order_reference, orders_count, new_customers, description)
values ('00000000-0000-0000-0000-00000000aa01', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1',
  '00000000-0000-0000-0000-0000000000f2', '2026-11-20', 1000.10, 100.05, 'USD', 'ecommerce_store', 'attributed', 'meta', 'ORD-1', 10, 4, 'Store sales');
select pg_temp.expect((select exchange_rate = 50.25 and gross_base = 50255.03 and refunds_base = 5027.51 and net_base = 45227.52
    and net_amount = 900.05 and created_by = auth.uid() and verified_by is null
  from public.financial_revenues where id = '00000000-0000-0000-0000-00000000aa01'),
  'revenue freezes the rate of its date and converts gross/refunds/net exactly');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency, order_reference)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '2026-11-21', 5, 'EGP', ' ord-1 ')$$, '23505',
  'a client order reference can only be recorded once (duplicate revenue prevention)');
insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency, order_reference)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f4', '2026-11-21', 5, 'EGP', 'ORD-1');
select pg_temp.expect(true, 'the same order reference may exist for a different client');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, campaign_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f3', '2026-11-21', 5, 'EGP')$$, '22023',
  'revenue can only be linked to campaigns, not plain projects');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, campaign_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f5', '2026-11-21', 5, 'EGP')$$, '22023',
  'revenue cannot be linked to another client''s campaign');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f9', '2026-11-21', 5, 'EGP')$$, '23503',
  'revenue cannot reference another organization''s client');
select pg_temp.expect_error($$insert into public.financial_revenues (organization_id, client_id, revenue_date, amount, refund_amount, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '2026-11-21', 5, 6, 'EGP')$$, '23514',
  'refunds cannot exceed the revenue amount');
select pg_temp.expect_error($$update public.financial_revenues set amount = 2000 where id = '00000000-0000-0000-0000-00000000aa01'$$, '55000',
  'revenue amounts cannot be overwritten');
select pg_temp.expect_error($$update public.financial_revenues set exchange_rate = 1 where id = '00000000-0000-0000-0000-00000000aa01'$$, '55000',
  'the frozen exchange rate cannot be changed');
select pg_temp.expect_error($$update public.financial_revenues set revenue_date = '2026-01-01' where id = '00000000-0000-0000-0000-00000000aa01'$$, '55000',
  'revenue dates cannot be changed');
update public.financial_revenues set verification_status = 'verified', description = 'Store sales (Shopify)'
where id = '00000000-0000-0000-0000-00000000aa01';
select pg_temp.expect((select verified_by = auth.uid() and verified_at is not null from public.financial_revenues
  where id = '00000000-0000-0000-0000-00000000aa01'), 'verifying revenue records who verified it and when');
update public.financial_revenues set verified_by = '00000000-0000-0000-0000-0000000000e1', verified_at = '2020-01-01' where id = '00000000-0000-0000-0000-00000000aa01';
select pg_temp.expect((select verified_by = auth.uid() and verified_at > '2026-01-01' from public.financial_revenues
  where id = '00000000-0000-0000-0000-00000000aa01'), 'verified_by / verified_at cannot be forged');
delete from public.financial_revenues where id = '00000000-0000-0000-0000-00000000aa01';
select pg_temp.expect(exists(select 1 from public.financial_revenues where id = '00000000-0000-0000-0000-00000000aa01'), 'RLS gives nobody delete rights on revenue');
select pg_temp.as_admin();
select pg_temp.expect_error($$delete from public.financial_revenues where id = '00000000-0000-0000-0000-00000000aa01'$$, '55000',
  'revenue cannot be deleted even bypassing RLS');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');

-- Adjustments ----------------------------------------------------------------------
insert into public.financial_adjustments (organization_id, revenue_id, kind, amount_delta, reason)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-00000000aa01', 'refund', 50, 'Customer return');
insert into public.financial_adjustments (organization_id, revenue_id, kind, amount_delta, reason)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-00000000aa01', 'correction', -0.10, 'Typo in amount');
select pg_temp.expect((select gross_amount = 1000.00 and refunds_total = 150.05 and net_amount = 849.95 and amount = 1000.10
  from public.financial_revenues where id = '00000000-0000-0000-0000-00000000aa01'),
  'adjustments are appended: the original amount is kept and totals follow');
select pg_temp.expect_error($$insert into public.financial_adjustments (organization_id, revenue_id, kind, amount_delta, reason)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-00000000aa01', 'refund', 900, 'Too much')$$, '22023',
  'refund adjustments cannot exceed the remaining revenue');
select pg_temp.expect_error($$insert into public.financial_adjustments (organization_id, revenue_id, kind, amount_delta, reason)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-00000000aa01', 'correction', -900, 'Too much')$$, '22023',
  'corrections cannot push revenue below its refunds');
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.financial_adjustments set amount_delta = 1$$, '55000', 'adjustments cannot be edited');
select pg_temp.expect_error($$delete from public.financial_adjustments$$, '55000', 'adjustments cannot be deleted');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');

-- Expenses ---------------------------------------------------------------------------
insert into public.financial_expenses (id, organization_id, client_id, campaign_id, category, expense_date, amount, currency, description, ad_platform)
values ('00000000-0000-0000-0000-00000000bb01', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1',
  '00000000-0000-0000-0000-0000000000f2', 'advertising', '2026-11-05', 200, 'USD', 'Meta ads November', 'meta');
insert into public.financial_expenses (organization_id, client_id, campaign_id, category, expense_date, amount, currency, description, paid_by)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2', 'photography', '2026-11-06', 3000, 'EGP', 'Shoot day', 'agency'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2', 'influencers', '2026-11-07', 1500.50, 'EGP', 'Creator fee', 'client'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2', 'agency_fees', '2026-11-08', 2000, 'EGP', 'Management fee', 'client');
insert into public.financial_expenses (organization_id, category, expense_date, amount, currency, description, paid_by)
values (current_setting('t.org')::uuid, 'other', '2026-11-09', 700, 'EGP', 'Software subscriptions', 'agency');
select pg_temp.expect((select amount_base = 9700.00 and exchange_rate = 48.5 from public.financial_expenses where id = '00000000-0000-0000-0000-00000000bb01'),
  'expenses convert with the rate of their own date');
select pg_temp.expect_error($$insert into public.financial_expenses (organization_id, category, expense_date, amount, currency, description, paid_by)
  values (current_setting('t.org')::uuid, 'other', '2026-11-09', 7, 'EGP', 'x', 'client')$$, '23514',
  'internal (client-less) expenses must be borne by the agency');
select pg_temp.expect_error($$insert into public.financial_expenses (organization_id, client_id, category, expense_date, amount, currency, description, ad_platform)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'photography', '2026-11-09', 7, 'EGP', 'x', 'meta')$$, '23514',
  'only advertising expenses carry an ad platform');
select pg_temp.expect_error($$update public.financial_expenses set category = 'other' where id = '00000000-0000-0000-0000-00000000bb01'$$, '55000',
  'expense categories cannot be changed after recording');
update public.financial_expenses set payment_status = 'paid', payment_method = 'card' where id = '00000000-0000-0000-0000-00000000bb01';
select pg_temp.expect((select payment_status = 'paid' from public.financial_expenses where id = '00000000-0000-0000-0000-00000000bb01'),
  'payment status stays editable');
select pg_temp.expect_error($$update public.financial_expenses set void_reason = 'x' where id = '00000000-0000-0000-0000-00000000bb01'$$, '23514',
  'voiding requires both a timestamp and a reason');

-- Rollups ------------------------------------------------------------------------------
select set_config('t.r', (select to_jsonb(r)::text from public.finance_campaign_rollup(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null,
  '00000000-0000-0000-0000-0000000000f2') r), true);
select pg_temp.expect((select (r->>'net_revenue')::numeric = round(1000.00 * 50.25, 2) - round(150.05 * 50.25, 2)
    and (r->>'attributed_revenue')::numeric = (r->>'net_revenue')::numeric
    and (r->>'ad_spend')::numeric = 9700.00 and (r->>'production')::numeric = 3000.00
    and (r->>'influencer')::numeric = 1500.50 and (r->>'agency_fees')::numeric = 2000.00 and (r->>'other_costs')::numeric = 0
    and (r->>'orders')::int = 10 and (r->>'has_budget')::boolean = false
  from (select current_setting('t.r')::jsonb r) x), 'campaign rollup sums each cost bucket in the base currency');
select pg_temp.expect((select (to_jsonb(r)->>'ad_spend')::numeric = 0 and (to_jsonb(r)->>'net_revenue')::numeric = 0
  from public.finance_campaign_rollup(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null,
    '00000000-0000-0000-0000-0000000000f2', 'google') r), 'the platform filter only counts entries tagged with that platform');
update public.financial_expenses set voided_at = now(), void_reason = 'Duplicate' where id = '00000000-0000-0000-0000-00000000bb01';
select pg_temp.expect((select (to_jsonb(r)->>'ad_spend')::numeric = 0 from public.finance_campaign_rollup(current_setting('t.org')::uuid,
  '2026-11-01', '2026-11-30', null, '00000000-0000-0000-0000-0000000000f2') r), 'voided entries drop out of the totals');
select pg_temp.expect((select voided_by = auth.uid() from public.financial_expenses where id = '00000000-0000-0000-0000-00000000bb01'),
  'voiding records who voided the entry');
select pg_temp.expect_error($$update public.financial_expenses set voided_at = null, void_reason = null where id = '00000000-0000-0000-0000-00000000bb01'$$, '55000',
  'voided entries cannot be restored or changed');
select pg_temp.expect((select (public.finance_agency_summary(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30')->>'agency_expenses')::numeric = 3700.00
  and (public.finance_agency_summary(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30')->>'internal_expenses')::numeric = 700.00),
  'MUSE expenses only include costs the agency bears');
select pg_temp.expect((select count(*) = 1 and bool_and(net_revenue::numeric > 0)
  from public.finance_monthly_trend(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30')),
  'monthly trend returns one row per month');

-- Budgets ----------------------------------------------------------------------------------
insert into public.campaign_budgets (organization_id, campaign_id, currency, approved_budget, expected_revenue, expected_ad_spend)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'USD', 1000, 3000, 600);
select pg_temp.expect((select (to_jsonb(r)->>'approved_budget')::numeric = 50250.00 and (to_jsonb(r)->>'has_budget')::boolean
  from public.finance_campaign_rollup(current_setting('t.org')::uuid, null, null, null, '00000000-0000-0000-0000-0000000000f2') r),
  'budgets convert to the base currency with the rate when they were set');
select pg_temp.expect_error($$insert into public.campaign_budgets (organization_id, campaign_id, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f3', 'EGP')$$, '22023', 'budgets are for campaigns only');

-- Ad performance -----------------------------------------------------------------------------
insert into public.ad_performance_daily (organization_id, campaign_id, client_id, platform, performance_date, impressions, clicks, conversions, leads, reported_spend, reported_conversion_value, currency)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f4', 'meta', '2026-11-05', 10000, 250, 12, 30, 200, 2400, 'USD');
select pg_temp.expect((select client_id = '00000000-0000-0000-0000-0000000000f1' and reported_spend_base = 9700.00 from public.ad_performance_daily
  where campaign_id = '00000000-0000-0000-0000-0000000000f2'), 'performance rows take the campaign''s client and convert reported spend');
select pg_temp.expect_error($$insert into public.ad_performance_daily (organization_id, campaign_id, client_id, platform, performance_date, currency)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1', 'meta', '2026-11-05', 'EGP')$$, '23505',
  'one performance row per campaign, platform and day');

-- Audit trail ----------------------------------------------------------------------------------
select pg_temp.expect((select count(*) >= 3 from public.financial_audit_logs where record_id = '00000000-0000-0000-0000-00000000aa01'),
  'every change to a revenue entry is in the financial audit log');
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.financial_audit_logs set action = 'INSERT'$$, '55000', 'the financial audit log is append-only');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect(exists(select 1 from public.activities where entity_type = 'revenue' and required_permission = 'finance.read'),
  'revenue activity is only visible with finance.read');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect((select count(*) = 0 from public.activities where entity_type in ('revenue', 'expense')), 'designers do not see financial activity');
select pg_temp.expect((select count(*) = 0 from public.financial_revenues), 'designers cannot read revenue');
select pg_temp.expect((select count(*) = 0 from public.financial_audit_logs), 'designers cannot read the financial audit log');
select pg_temp.expect((select count(*) = 0 from public.finance_campaign_rollup(current_setting('t.org')::uuid) r where r.net_revenue::numeric > 0),
  'rollups expose no revenue without finance.read');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect((select count(*) >= 1 from public.financial_revenues), 'finance.read can read revenue');
select pg_temp.expect((select count(*) > 0 from public.financial_audit_logs), 'finance.read + audit.read can read the financial audit log');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e6');
select pg_temp.expect((select count(*) = 0 from public.financial_revenues where organization_id = current_setting('t.org')::uuid)
  and (select count(*) = 0 from public.currency_rates where organization_id = current_setting('t.org')::uuid),
  'outsiders see no financial data');

-- Base currency lock and receipts storage ----------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_error($$update public.organizations set base_currency = 'USD' where id = current_setting('t.org')::uuid$$, '55000',
  'the base currency is locked once financial records exist');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
insert into storage.objects (bucket_id, name, owner) values ('receipts', current_setting('t.org') || '/expenses/r1/receipt.pdf', auth.uid());
select pg_temp.expect(exists(select 1 from storage.objects where bucket_id = 'receipts'), 'finance.write can upload receipts');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect((select count(*) = 0 from storage.objects where bucket_id = 'receipts'), 'receipts are private to finance.read');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner) values ('receipts', current_setting('t.org') || '/expenses/r2/x.pdf', auth.uid())$$,
  '42501', 'without finance.write, receipts cannot be uploaded');

rollback;
\echo 'All Phase 3 financial tests passed.'
