-- =============================================================================
-- AgencyOS — Phase 5 automation tests (migration 0009): integration secrets,
-- account selection, campaign mapping and duplicate protection, imports,
-- attribution models, financial alerts, notifications and saved forecasts.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/automations_phase5.test.sql
-- Runs in a transaction that is rolled back.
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
-- e1 owner · e2 finance manager (finance.write + integrations.manage)
-- e3 operations manager (finance.read only) · e4 designer · e5 outsider
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, 'p5-' || n || '@phase5.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 5) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select set_config('t.org', public.create_organization('Phase 5 (test)', 'p5-test', 'EGP', null)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
select set_config('t.other', public.create_organization('Other P5 (test)', 'p5-test-other', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.organization_members (organization_id, user_id, role, status)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e2', 'finance_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e3', 'operations_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e4', 'designer', 'active');
insert into public.clients (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000005c1', current_setting('t.org')::uuid, 'P5 Client One'),
  ('00000000-0000-0000-0000-0000000005c2', current_setting('t.org')::uuid, 'P5 Client Two'),
  ('00000000-0000-0000-0000-0000000005c9', current_setting('t.other')::uuid, 'Foreign Client');
insert into public.projects (id, organization_id, client_id, name, kind, status) values
  ('00000000-0000-0000-0000-0000000005a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c1', 'P5 Campaign X', 'campaign', 'active'),
  ('00000000-0000-0000-0000-0000000005a2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c1', 'P5 Campaign Y', 'campaign', 'active'),
  ('00000000-0000-0000-0000-0000000005a3', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c2', 'P5 Campaign Z', 'campaign', 'active'),
  ('00000000-0000-0000-0000-0000000005a4', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c1', 'P5 Branding', 'project', 'active');

-- Integration data as the server writes it (service role).
insert into public.ad_platform_connections (id, organization_id, platform, external_user_id, external_user_name, token_expires_at)
values ('00000000-0000-0000-0000-0000000005f1', current_setting('t.org')::uuid, 'meta', 'fb-user-1', 'MUSE Ads', now() + interval '60 days');
insert into public.ad_platform_tokens (connection_id, organization_id, token_enc)
values ('00000000-0000-0000-0000-0000000005f1', current_setting('t.org')::uuid, 'v1:iv:tag:ciphertext');
insert into public.ad_oauth_states (state_hash, organization_id, user_id, platform)
values ('hash', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e2', 'meta');
insert into public.ad_accounts (id, organization_id, connection_id, platform, external_account_id, name, currency)
values ('00000000-0000-0000-0000-0000000005b1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005f1', 'meta', 'act_1', 'Nile Ads', 'EGP');
insert into public.ad_external_campaigns (id, organization_id, account_id, platform, external_campaign_id, name) values
  ('00000000-0000-0000-0000-0000000005e1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005b1', 'meta', '111', 'Spring | Prospecting'),
  ('00000000-0000-0000-0000-0000000005e2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005b1', 'meta', '222', 'Spring | Retargeting');

-- Secrets ------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_error($$select * from public.ad_platform_tokens$$, '42501', 'even owners cannot read stored tokens');
select pg_temp.expect_error($$select * from public.ad_oauth_states$$, '42501', 'OAuth state is not readable by users');
select pg_temp.expect_error($$select * from public.org_secrets$$, '42501', 'organization secrets are not readable by users');
select pg_temp.expect_error($$insert into public.ad_platform_tokens (connection_id, organization_id, token_enc)
  values ('00000000-0000-0000-0000-0000000005f1', current_setting('t.org')::uuid, 'x')$$, '42501', 'users cannot write tokens');
select pg_temp.expect_error($$insert into public.ad_platform_connections (organization_id, platform, external_user_id)
  values (current_setting('t.org')::uuid, 'google', 'x')$$, '42501', 'connections are created by the server only');

-- Visibility and account selection ------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect((select count(*) from public.ad_platform_connections) = 0
  and (select count(*) from public.ad_accounts) = 0, 'designers see no integrations');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect((select count(*) from public.ad_accounts) = 1, 'finance readers see ad accounts');
update public.ad_accounts set is_selected = true where id = '00000000-0000-0000-0000-0000000005b1';
select pg_temp.expect(not (select is_selected from public.ad_accounts where id = '00000000-0000-0000-0000-0000000005b1'),
  'without integrations.manage, accounts cannot be selected');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
update public.ad_accounts set is_selected = true, client_id = '00000000-0000-0000-0000-0000000005c1'
where id = '00000000-0000-0000-0000-0000000005b1';
select pg_temp.expect((select is_selected from public.ad_accounts where id = '00000000-0000-0000-0000-0000000005b1'),
  'integrations.manage can select an account and set its client');
select pg_temp.expect_error($$update public.ad_accounts set client_id = '00000000-0000-0000-0000-0000000005c9'
  where id = '00000000-0000-0000-0000-0000000005b1'$$, '23503', 'an account cannot be given another organization''s client');

-- Campaign mapping ------------------------------------------------------------------
select pg_temp.expect_error($$insert into public.ad_campaign_mappings (organization_id, external_campaign_id, campaign_id)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000005a4')$$, '22023',
  'only campaigns can be mapped');
select pg_temp.expect_error($$insert into public.ad_campaign_mappings (organization_id, external_campaign_id, campaign_id)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000005a3')$$, '22023',
  'an account of one client cannot feed another client''s campaign');
insert into public.ad_campaign_mappings (organization_id, external_campaign_id, campaign_id)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000005a1'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e2', '00000000-0000-0000-0000-0000000005a1');
select pg_temp.expect((select count(*) from public.ad_campaign_mappings where campaign_id = '00000000-0000-0000-0000-0000000005a1') = 2,
  'one internal campaign can map to several external campaigns');
select pg_temp.expect_error($$insert into public.ad_campaign_mappings (organization_id, external_campaign_id, campaign_id)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000005a2')$$, '23505',
  'an external campaign maps to one internal campaign only (no double counting)');
update public.ad_campaign_mappings set campaign_id = '00000000-0000-0000-0000-0000000005a2'
  where external_campaign_id = '00000000-0000-0000-0000-0000000005e1';
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.ad_campaign_mappings set campaign_id = '00000000-0000-0000-0000-0000000005a2'
  where external_campaign_id = '00000000-0000-0000-0000-0000000005e1'$$, '55000', 'mappings cannot be edited, even bypassing RLS');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_error($$update public.ad_accounts set client_id = '00000000-0000-0000-0000-0000000005c2'
  where id = '00000000-0000-0000-0000-0000000005b1'$$, '23514', 'an account cannot switch client while mapped to another client''s campaigns');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect_error($$insert into public.ad_campaign_mappings (organization_id, external_campaign_id, campaign_id)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005e2', '00000000-0000-0000-0000-0000000005a2')$$, '42501',
  'designers cannot map campaigns');

-- Delivery data: API rows supersede manual rows for the same day -------------------
select pg_temp.as_admin();
insert into public.ad_performance_daily (organization_id, campaign_id, client_id, platform, performance_date, source,
  external_campaign_id, impressions, clicks, reported_spend, reported_conversion_value, currency, exchange_rate)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000005c1', 'meta', '2026-11-01', 'manual',
        null, 1000, 10, 100, null, 'EGP', 1),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000005c1', 'meta', '2026-11-02', 'manual',
        null, 2000, 20, 200, null, 'EGP', 1),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000005c1', 'meta', '2026-11-01', 'api',
        '111', 1500, 15, 150, 900, 'EGP', 1),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000005c1', 'meta', '2026-11-01', 'api',
        '222', 500, 5, 50, 300, 'EGP', 1);
select pg_temp.expect_error($$insert into public.ad_performance_daily (organization_id, campaign_id, client_id, platform, performance_date,
  source, impressions, clicks, reported_spend, currency, exchange_rate) values (current_setting('t.org')::uuid,
  '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000005c1', 'meta', '2026-11-03', 'api', 1, 0, 1, 'EGP', 1)$$,
  '23514', 'API rows must name their external campaign');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect((select reported_spend from public.finance_campaign_rollup(current_setting('t.org')::uuid,
  p_campaign => '00000000-0000-0000-0000-0000000005a1'::uuid)) = '400.00',
  'a manual row for a day the API also reported is not counted twice (150 + 50 API, 200 manual on another day)');
select pg_temp.expect((select sum(reported_value::numeric) from public.platform_reported_by_campaign(current_setting('t.org')::uuid,
  '2026-11-01', '2026-11-30', null, '00000000-0000-0000-0000-0000000005a1')) = 1200,
  'platform-reported value is kept per platform and not merged into revenue');

-- Removing a mapping removes what was imported through it.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
delete from public.ad_campaign_mappings where external_campaign_id = '00000000-0000-0000-0000-0000000005e2';
select pg_temp.expect((select count(*) from public.ad_performance_daily
  where campaign_id = '00000000-0000-0000-0000-0000000005a1' and external_campaign_id = '222') = 0
  and (select count(*) from public.ad_performance_daily where campaign_id = '00000000-0000-0000-0000-0000000005a1' and external_campaign_id = '111') = 1,
  'removing a mapping removes only the data that came through it');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect((select count(*) from public.financial_audit_logs where table_name = 'ad_performance_daily' and action = 'DELETE') = 1,
  'that removal is in the financial audit log');

-- Imports ---------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect_error($$select public.commit_import(current_setting('t.org')::uuid, 'sales', 'x.csv',
  '[{"client_id":"00000000-0000-0000-0000-0000000005c1","revenue_date":"2026-11-05","amount":10,"currency":"EGP"}]')$$, '42501',
  'without finance.write, nothing can be imported');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select set_config('t.imp', public.commit_import(current_setting('t.org')::uuid, 'sales', 'sales.csv', jsonb_build_array(
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'campaign_id', '00000000-0000-0000-0000-0000000005a1',
    'revenue_date', '2026-11-05', 'amount', 1000, 'currency', 'EGP', 'order_reference', 'ORD-1', 'verification_status', 'verified'),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'revenue_date', '2026-11-06', 'amount', 250.5,
    'currency', 'EGP', 'order_reference', 'ORD-2')))::text, true);
select pg_temp.expect((current_setting('t.imp')::jsonb->>'inserted')::int = 2, 'sales import inserts rows');
select pg_temp.expect((select bool_and(verification_status = 'unverified' and import_batch_id is not null) from public.financial_revenues
  where order_reference in ('ORD-1', 'ORD-2')), 'imported sales are unverified and traceable to their batch');
select set_config('t.imp', public.commit_import(current_setting('t.org')::uuid, 'sales', 'sales-again.csv', jsonb_build_array(
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'revenue_date', '2026-11-05', 'amount', 1000,
    'currency', 'EGP', 'order_reference', 'ord-1 '),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'revenue_date', '2026-11-07', 'amount', 75,
    'currency', 'EGP', 'order_reference', 'ORD-3')))::text, true);
select pg_temp.expect((current_setting('t.imp')::jsonb->>'inserted')::int = 1 and (current_setting('t.imp')::jsonb->>'skipped')::int = 1,
  'a re-imported order reference is skipped, not duplicated');
select pg_temp.expect_error($$select public.commit_import(current_setting('t.org')::uuid, 'expenses', 'bad.csv', jsonb_build_array(
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'category', 'production', 'expense_date', '2026-11-05',
    'amount', 10, 'currency', 'EGP', 'description', 'Good row'),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'category', 'production', 'expense_date', '2026-11-05',
    'amount', 10, 'currency', 'USD', 'description', 'No USD rate')))$$, '22023', 'a row without an exchange rate fails the import');
select pg_temp.expect((select count(*) from public.financial_expenses where description = 'Good row') = 0
  and (select count(*) from public.import_batches where file_name = 'bad.csv') = 0, 'a failed import saves nothing (all or nothing)');
select set_config('t.imp', public.commit_import(current_setting('t.org')::uuid, 'ad_performance', 'meta.csv', jsonb_build_array(
  jsonb_build_object('campaign_id', '00000000-0000-0000-0000-0000000005a2', 'platform', 'google', 'performance_date', '2026-11-01',
    'impressions', 100, 'clicks', 3, 'reported_spend', 20, 'currency', 'EGP'),
  jsonb_build_object('campaign_id', '00000000-0000-0000-0000-0000000005a1', 'platform', 'meta', 'performance_date', '2026-11-02',
    'impressions', 9, 'clicks', 1, 'reported_spend', 9, 'currency', 'EGP')))::text, true);
select pg_temp.expect((current_setting('t.imp')::jsonb->>'inserted')::int = 1 and (current_setting('t.imp')::jsonb->>'skipped')::int = 1,
  'performance rows that already exist are skipped, never overwritten');

-- Attribution ----------------------------------------------------------------------
-- C-1: 1000, touches X click -6d (meta), Y click -3d (google), X view -12h (meta). C-2: 500, no touches.
select set_config('t.imp', public.commit_import(current_setting('t.org')::uuid, 'conversions', 'conv.csv', jsonb_build_array(
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'order_reference', 'ORD-1', 'converted_at', '2026-11-20T12:00:00Z',
    'value', 1000, 'currency', 'EGP', 'platform', 'meta', 'external_campaign_id', '111', 'touched_at', '2026-11-14T12:00:00Z', 'interaction', 'click'),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'order_reference', 'ORD-1', 'converted_at', '2026-11-20T12:00:00Z',
    'value', 1000, 'currency', 'EGP', 'platform', 'google', 'campaign_id', '00000000-0000-0000-0000-0000000005a2', 'touched_at', '2026-11-17T12:00:00Z'),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'order_reference', 'ORD-1', 'converted_at', '2026-11-20T12:00:00Z',
    'value', 1000, 'currency', 'EGP', 'platform', 'meta', 'campaign_id', '00000000-0000-0000-0000-0000000005a1', 'touched_at', '2026-11-20T00:00:00Z', 'interaction', 'view'),
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'order_reference', 'ORD-9', 'converted_at', '2026-11-21T12:00:00Z',
    'value', 500, 'currency', 'EGP')))::text, true);
select pg_temp.expect((current_setting('t.imp')::jsonb->>'inserted')::int = 2
  and (select count(*) from public.conversion_touchpoints) = 3, 'conversions import groups touchpoints by order');
select pg_temp.expect((select campaign_id from public.conversion_touchpoints where external_campaign_id = '111')
  = '00000000-0000-0000-0000-0000000005a1', 'an external campaign ID resolves through the manual mapping');
select pg_temp.expect((select revenue_id is not null from public.conversion_events where order_reference = 'ORD-1'),
  'a conversion links to the recorded sale with the same order reference');
select set_config('t.imp', public.commit_import(current_setting('t.org')::uuid, 'conversions', 'conv2.csv', jsonb_build_array(
  jsonb_build_object('client_id', '00000000-0000-0000-0000-0000000005c1', 'order_reference', 'ord-1', 'converted_at', '2026-11-20T12:00:00Z',
    'value', 1000, 'currency', 'EGP', 'platform', 'google', 'campaign_id', '00000000-0000-0000-0000-0000000005a2', 'touched_at', '2026-11-19T12:00:00Z')))::text, true);
select pg_temp.expect((current_setting('t.imp')::jsonb->>'inserted')::int = 0 and (select count(*) from public.conversion_touchpoints) = 3,
  'the same order reported again (e.g. by another platform) is counted once');

create temp table _attr as
select 'first' m, * from public.attribution_by_campaign(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null, 'first_touch', 7, 1)
union all select 'last', * from public.attribution_by_campaign(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null, 'last_touch', 7, 1)
union all select 'pos', * from public.attribution_by_campaign(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null, 'position_based', 7, 1)
union all select 'noview', * from public.attribution_by_campaign(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null, 'last_touch', 7, 0)
union all select 'short', * from public.attribution_by_campaign(current_setting('t.org')::uuid, '2026-11-01', '2026-11-30', null, 'first_touch', 5, 1);
select pg_temp.expect((select sum(attributed_value::numeric) from _attr where m = 'first' and campaign_id = '00000000-0000-0000-0000-0000000005a1') = 1000,
  'first touch credits the first eligible touch');
select pg_temp.expect((select sum(attributed_value::numeric) from _attr where m = 'last' and campaign_id = '00000000-0000-0000-0000-0000000005a1') = 1000,
  'last touch credits the last eligible touch');
select pg_temp.expect((select sum(attributed_value::numeric) from _attr where m = 'pos' and campaign_id = '00000000-0000-0000-0000-0000000005a1') = 800
  and (select sum(attributed_value::numeric) from _attr where m = 'pos' and campaign_id = '00000000-0000-0000-0000-0000000005a2') = 200,
  'position based splits 40 / 20 / 40');
select pg_temp.expect((select sum(attributed_value::numeric) from _attr where m = 'noview' and campaign_id = '00000000-0000-0000-0000-0000000005a2') = 1000,
  'with no view window, view-through touches are ignored');
select pg_temp.expect((select sum(attributed_value::numeric) from _attr where m = 'short' and campaign_id = '00000000-0000-0000-0000-0000000005a2') = 1000,
  'touches outside the click window are ignored');
select pg_temp.expect((select bool_and(t = 1500) from (select m, sum(attributed_value::numeric) t from _attr group by m) x),
  'every model credits each conversion exactly once (attributed + unattributed = total)');
select pg_temp.expect((select attributed_value::numeric from _attr where m = 'first' and campaign_id is null) = 500,
  'conversions with no eligible touch are reported as unattributed');
select pg_temp.expect((select sum(verified_value::numeric) from _attr where m = 'first') = 0,
  'only conversions linked to verified sales count as verified');
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.conversion_events set value = 1 where order_reference = 'ORD-1'$$, '55000',
  'conversions cannot be edited, even bypassing RLS');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_error($$insert into public.conversion_touchpoints (organization_id, conversion_id, platform, campaign_id, touched_at)
  select current_setting('t.org')::uuid, id, 'meta', '00000000-0000-0000-0000-0000000005a3', converted_at - interval '1 day'
  from public.conversion_events where order_reference = 'ORD-9'$$, '22023', 'a touchpoint cannot credit another client''s campaign');
select pg_temp.expect_error($$insert into public.conversion_touchpoints (organization_id, conversion_id, platform, campaign_id, touched_at)
  select current_setting('t.org')::uuid, id, 'meta', '00000000-0000-0000-0000-0000000005a1', converted_at + interval '1 day'
  from public.conversion_events where order_reference = 'ORD-9'$$, '22023', 'a touchpoint cannot come after its conversion');

insert into public.attribution_settings (organization_id, model, click_window_days, view_window_days)
values (current_setting('t.org')::uuid, 'position_based', 14, 1);
select pg_temp.expect_error($$insert into public.attribution_settings (organization_id, client_id, position_first_pct, position_last_pct)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c1', 60, 50)$$, '23514', 'position shares cannot exceed 100%');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect_error($$insert into public.attribution_settings (organization_id, client_id, model)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c2', 'first_touch')$$, '42501',
  'attribution settings need finance.write');

-- Financial alerts -------------------------------------------------------------------
select pg_temp.as_admin();
insert into public.campaign_budgets (organization_id, campaign_id, currency, exchange_rate, approved_budget)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a2', 'EGP', 1, 1000);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
insert into public.financial_expenses (organization_id, client_id, campaign_id, category, expense_date, amount, currency, description)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-0000000005a2', 'advertising',
        '2026-11-10', 1200, 'EGP', 'Search ads');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect_error($$select public.evaluate_financial_alerts(current_setting('t.org')::uuid)$$, '42501',
  'designers cannot run alert checks');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select set_config('t.al', public.evaluate_financial_alerts(current_setting('t.org')::uuid)::text, true);
select pg_temp.expect((select severity = 'critical' from public.financial_alerts
  where campaign_id = '00000000-0000-0000-0000-0000000005a2' and kind = 'budget_overrun'), 'an over-budget campaign raises a critical alert');
select pg_temp.expect((select count(*) from public.financial_alerts where campaign_id = '00000000-0000-0000-0000-0000000005a2' and kind = 'low_roas') = 1,
  'ad spend with no revenue raises a low ROAS alert');
select pg_temp.expect((select count(*) from public.financial_alerts where kind = 'platform_overclaim') = 0,
  'platform value below the overclaim minimum raises nothing');
select pg_temp.expect((select count(*) from public.notifications where kind = 'financial_alert') >= 2,
  'new alerts notify the person checking (finance.read)');
select public.evaluate_financial_alerts(current_setting('t.org')::uuid);
select pg_temp.expect((select count(*) from public.financial_alerts where kind = 'budget_overrun') = 1,
  'running the check again does not duplicate alerts');
select public.acknowledge_financial_alert((select id from public.financial_alerts where kind = 'budget_overrun'));
select pg_temp.expect((select status = 'acknowledged' and acknowledged_by = '00000000-0000-0000-0000-0000000000e3'
  from public.financial_alerts where kind = 'budget_overrun'), 'alerts can be acknowledged');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
update public.financial_alert_rules set threshold = 150 where organization_id = current_setting('t.org')::uuid and kind = 'budget_overrun';
select public.evaluate_financial_alerts(current_setting('t.org')::uuid);
select pg_temp.expect((select status = 'resolved' from public.financial_alerts where kind = 'budget_overrun'),
  'an alert resolves when its condition clears');
select pg_temp.expect((select count(*) from public.financial_alerts where kind = 'budget_warning' and status = 'open') = 1,
  'the campaign drops to a budget warning');
select pg_temp.expect_error($$update public.financial_alert_rules set threshold = 2.5
  where organization_id = current_setting('t.org')::uuid and kind = 'overdue_invoice'$$, '23514', 'day thresholds are whole days');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
update public.financial_alert_rules set enabled = false where organization_id = current_setting('t.org')::uuid;
select pg_temp.expect((select bool_and(enabled) from public.financial_alert_rules where organization_id = current_setting('t.org')::uuid),
  'without finance.write, alert rules cannot be changed');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect((select count(*) from public.financial_alerts) = 0, 'designers see no financial alerts');

select pg_temp.as_admin();
update public.ad_platform_connections set status = 'expired' where id = '00000000-0000-0000-0000-0000000005f1';
select public.evaluate_financial_alerts(current_setting('t.org')::uuid);
select pg_temp.expect((select severity = 'critical' from public.financial_alerts where kind = 'token_expiring' and status = 'open'),
  'an expired connection raises a reconnect alert');
select pg_temp.expect((select count(*) from public.notifications where kind = 'integration'
  and user_id = '00000000-0000-0000-0000-0000000000e2') = 1, 'integration alerts notify integrations.manage');

-- Notifications ----------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into public.tasks (organization_id, project_id, title, assignee_id)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a4', 'Draft brief', '00000000-0000-0000-0000-0000000000e4');
insert into public.notification_preferences (organization_id, user_id, kind, in_app)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e1', 'task_assigned', false);
select pg_temp.expect_error($$insert into public.notification_preferences (organization_id, user_id, kind, in_app)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e4', 'task_assigned', false)$$, '42501',
  'people can only set their own preferences');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect((select count(*) from public.notifications where kind = 'task_assigned' and title like '%Draft brief') = 1,
  'assigning a task notifies the assignee');
insert into public.tasks (organization_id, project_id, title, assignee_id)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a4', 'Self task', '00000000-0000-0000-0000-0000000000e4');
select pg_temp.expect((select count(*) from public.notifications where title like '%Self task') = 0, 'self-assignment is not notified');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect((select count(*) from public.notifications where kind = 'task_assigned') = 0, 'people only see their own notifications');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
insert into public.tasks (organization_id, project_id, title, assignee_id)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000005a4', 'For the owner', '00000000-0000-0000-0000-0000000000e1');
select pg_temp.as_admin();
select pg_temp.expect((select count(*) from public.notifications where title like '%For the owner') = 0,
  'a kind turned off in preferences is not delivered');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4');
select set_config('t.read', public.mark_notifications_read(current_setting('t.org')::uuid)::text, true);
select pg_temp.expect(current_setting('t.read') = '1' and (select count(*) from public.notifications where read_at is null) = 0,
  'notifications can be marked read');
select pg_temp.expect_error($$insert into public.notifications (organization_id, user_id, kind, title)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e1', 'task_due', 'Fake')$$, '42501',
  'notifications cannot be forged');
select pg_temp.expect_error($$select public.notify(current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e1', 'task_due', 'Fake', null, null)$$,
  '42501', 'the internal notify function is not callable');
select pg_temp.expect_error($$select public.run_scheduled_notifications(current_setting('t.org')::uuid)$$, '42501',
  'scheduled notifications run only from the scheduler');

-- Forecasts --------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect_error($$select public.save_forecast(current_setting('t.org')::uuid,
  '{"name":"Q1","method":"linear_trend","history_months":6,"horizon_months":3,"first_period":"2027-01-01"}',
  '[{"period":"2027-01-01","metric":"net_revenue","expected":100}]')$$, '42501', 'without finance.write, forecasts cannot be saved');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select set_config('t.fc', public.save_forecast(current_setting('t.org')::uuid,
  '{"name":"Q1 outlook","method":"linear_trend","history_months":6,"horizon_months":2,"first_period":"2027-01-01"}',
  '[{"period":"2027-01-01","metric":"net_revenue","expected":100.25,"lower_bound":80,"upper_bound":120},
    {"period":"2027-02-01","metric":"net_revenue","expected":110,"lower_bound":85,"upper_bound":135}]')::text, true);
select pg_temp.expect((select base_currency = 'EGP' and created_by = '00000000-0000-0000-0000-0000000000e2'
  from public.financial_forecasts where id = current_setting('t.fc')::uuid)
  and (select sum(expected) from public.financial_forecast_lines where forecast_id = current_setting('t.fc')::uuid) = 210.25,
  'a forecast is saved with its lines in the base currency');
update public.financial_forecasts set name = 'x' where id = current_setting('t.fc')::uuid;
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.financial_forecasts set name = 'x' where id = current_setting('t.fc')::uuid$$, '55000',
  'saved forecasts cannot be edited');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_error($$select public.save_forecast(current_setting('t.org')::uuid,
  '{"name":"Bad","method":"average","history_months":6,"horizon_months":1,"first_period":"2027-01-15"}',
  '[{"period":"2027-01-01","metric":"net_revenue","expected":1}]')$$, '23514', 'forecast periods start on the first of a month');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
select pg_temp.expect((select count(*) from public.financial_forecasts) = 0 and (select count(*) from public.conversion_events) = 0
  and (select count(*) from public.import_batches) = 0, 'outsiders see none of it');

select pg_temp.as_admin();
\echo 'All Phase 5 automation tests passed.'
rollback;
