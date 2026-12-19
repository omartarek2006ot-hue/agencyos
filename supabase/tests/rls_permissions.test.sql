-- =============================================================================
-- AgencyOS — Row Level Security & integrity tests
-- Run against a database with all migrations applied (e.g. `supabase start`):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_permissions.test.sql
-- Everything runs in a transaction that is rolled back. Any failure raises.
-- =============================================================================
begin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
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

-- Fixtures -------------------------------------------------------------------
insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@muse.test',    'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a2', 'designer@muse.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a3', 'finance@muse.test',  'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a4', 'outsider@other.test','authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-0000-0000-0000000000a5', 'client@brand.test',  'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

select pg_temp.expect((select count(*) from public.profiles where id::text like '00000000-0000-0000-0000-0000000000a_') = 5, 'profiles auto-created for new auth users');

-- Works on empty and already-seeded databases: allow the fixture owner to bootstrap.
update public.platform_settings set allow_multi_org = true;

-- Owner bootstraps MUSE through the RPC.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.create_organization('MUSE (test)', 'rls-test-muse', 'EGP', 'Creating Influence');
select pg_temp.expect((select count(*) from public.organizations) = 1, 'owner sees own organization');
select pg_temp.expect(public.current_member_role((select id from public.organizations where slug='rls-test-muse')) = 'owner', 'creator becomes owner');

do $$ begin
  perform public.create_organization('Second', 'second', 'EGP', null);
  raise exception 'FAILED: second organization should be refused';
exception when insufficient_privilege then raise notice 'ok - a member cannot create a second organization';
end $$;

-- A second organization is refused while multi-org is disabled.
select pg_temp.as_admin();
update public.platform_settings set allow_multi_org = false;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
do $$ begin
  perform public.create_organization('Other Agency', 'rls-test-other', 'USD', null);
  raise exception 'FAILED: second tenant should be refused while multi-org is off';
exception when insufficient_privilege then raise notice 'ok - single-organization deployment enforced';
end $$;

-- Outsider creates a separate org (tenant isolation fixture).
select pg_temp.as_admin();
update public.platform_settings set allow_multi_org = true;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
select set_config('test.other_org', public.create_organization('Other Agency', 'rls-test-other', 'USD', null)::text, false);
insert into public.clients (organization_id, name) select id, 'Outsider Client' from public.organizations where slug = 'rls-test-other';

-- Owner adds staff.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into public.organization_members (organization_id, user_id, role)
select id, '00000000-0000-0000-0000-0000000000a2', 'designer' from public.organizations where slug = 'rls-test-muse';
insert into public.organization_members (organization_id, user_id, role)
select id, '00000000-0000-0000-0000-0000000000a3', 'finance_manager' from public.organizations where slug = 'rls-test-muse';

insert into public.clients (id, organization_id, name, status)
select '00000000-0000-0000-0000-0000000000c1', id, 'Nile Cosmetics', 'active' from public.organizations where slug = 'rls-test-muse';
insert into public.projects (id, organization_id, client_id, name, kind, type, budget)
select '00000000-0000-0000-0000-0000000000b1', id, '00000000-0000-0000-0000-0000000000c1', 'Summer Glow', 'campaign', 'social_media_campaign', 150000.50
from public.organizations where slug = 'rls-test-muse';
insert into public.tasks (organization_id, project_id, title, assignee_id)
select id, '00000000-0000-0000-0000-0000000000b1', 'Shoot moodboard', '00000000-0000-0000-0000-0000000000a2' from public.organizations where slug = 'rls-test-muse';

select pg_temp.expect((select client_id from public.tasks where title = 'Shoot moodboard') = '00000000-0000-0000-0000-0000000000c1', 'task inherits client from project');
select pg_temp.expect((select count(*) from public.clients) = 1, 'owner sees only MUSE clients (tenant isolation)');
select pg_temp.expect((select count(*) from public.activities where entity_type = 'client') >= 1, 'activity feed records client creation');
select pg_temp.expect((select count(*) from public.audit_logs where table_name = 'projects') = 1, 'audit log records project insert');

-- Cross-tenant write is rejected.
do $$ begin
  insert into public.clients (organization_id, name) values (current_setting('test.other_org')::uuid, 'Hack');
  raise exception 'FAILED: cross-tenant insert should be refused';
exception when insufficient_privilege then raise notice 'ok - cross-tenant client insert refused';
end $$;

-- Designer -------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect((select count(*) from public.clients) = 1, 'designer can read clients');
select pg_temp.expect((select count(*) from public.invoices) = 0, 'designer sees no invoices');
select pg_temp.expect((select count(*) from public.audit_logs) = 0, 'designer cannot read audit logs');
do $$ begin
  insert into public.clients (organization_id, name) select id, 'Nope' from public.organizations where slug = 'rls-test-muse';
  raise exception 'FAILED: designer should not create clients';
exception when insufficient_privilege then raise notice 'ok - designer cannot create clients';
end $$;
update public.tasks set status = 'completed' where title = 'Shoot moodboard';
select pg_temp.expect((select completed_at is not null from public.tasks where title = 'Shoot moodboard'), 'designer can complete a task; completed_at set');
delete from public.tasks where title = 'Shoot moodboard';
select pg_temp.expect((select count(*) from public.tasks) = 1, 'designer cannot delete tasks (row silently filtered by RLS)');
do $$ begin
  update public.organization_members set role = 'owner' where user_id = auth.uid();
  if exists (select 1 from public.organization_members where user_id = auth.uid() and role = 'owner') then
    raise exception 'FAILED: designer escalated own role';
  end if;
  raise notice 'ok - designer cannot escalate own role';
exception when insufficient_privilege then raise notice 'ok - designer cannot escalate own role';
end $$;

-- Finance manager & billing integrity ----------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
insert into public.invoices (id, organization_id, client_id, currency, due_date, discount_amount)
select '00000000-0000-0000-0000-0000000000d1', id, '00000000-0000-0000-0000-0000000000c1', 'EGP', current_date + 14, 100
from public.organizations where slug = 'rls-test-muse';
insert into public.invoice_items (organization_id, invoice_id, description, quantity, unit_price, tax_rate)
select id, '00000000-0000-0000-0000-0000000000d1', 'Monthly retainer', 1, 10000.00, 14 from public.organizations where slug = 'rls-test-muse';
insert into public.invoice_items (organization_id, invoice_id, description, quantity, unit_price, tax_rate)
select id, '00000000-0000-0000-0000-0000000000d1', 'Photography day', 2.5, 3333.33, 0 from public.organizations where slug = 'rls-test-muse';

-- 10000 + 8333.33 (2.5 × 3333.33 = 8333.325 → 8333.33) ; tax 1400 ; discount 100
select pg_temp.expect((select subtotal = 18333.33 and tax_total = 1400.00 and total = 19633.33 from public.invoices where id = '00000000-0000-0000-0000-0000000000d1'), 'invoice totals computed in NUMERIC');
select pg_temp.expect((select invoice_number like 'INV-____-0001' from public.invoices where id = '00000000-0000-0000-0000-0000000000d1'), 'invoice number assigned');

update public.invoices set total = 1 where id = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.expect((select total = 19633.33 from public.invoices where id = '00000000-0000-0000-0000-0000000000d1'), 'client-submitted totals are ignored');

do $$ begin
  insert into public.payments (organization_id, invoice_id, client_id, amount, currency)
  select id, '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 10, 'EGP' from public.organizations where slug = 'rls-test-muse';
  raise exception 'FAILED: payment on a draft should be refused';
exception when object_not_in_prerequisite_state then raise notice 'ok - payments refused on draft invoices';
end $$;

update public.invoices set status = 'sent' where id = '00000000-0000-0000-0000-0000000000d1';
insert into public.payments (organization_id, invoice_id, client_id, amount, currency)
select id, '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 5000, 'EGP' from public.organizations where slug = 'rls-test-muse';
select pg_temp.expect((select status = 'partially_paid' and balance_due = 14633.33 from public.invoices where id = '00000000-0000-0000-0000-0000000000d1'), 'partial payment updates status and balance');

do $$ begin
  insert into public.invoice_items (organization_id, invoice_id, description, unit_price)
  select id, '00000000-0000-0000-0000-0000000000d1', 'Sneaky', 1 from public.organizations where slug = 'rls-test-muse';
  raise exception 'FAILED: items on issued invoice should be refused';
exception when object_not_in_prerequisite_state then raise notice 'ok - issued invoice line items are locked';
end $$;

do $$ begin
  insert into public.payments (organization_id, invoice_id, client_id, amount, currency)
  select id, '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 999999, 'EGP' from public.organizations where slug = 'rls-test-muse';
  raise exception 'FAILED: overpayment should be refused';
exception when invalid_parameter_value then raise notice 'ok - overpayment refused';
end $$;

do $$ begin
  update public.payments set amount = 1;
  raise exception 'FAILED: payment edit should be refused';
exception when object_not_in_prerequisite_state then raise notice 'ok - payments cannot be edited';
end $$;

delete from public.payments;
select pg_temp.expect((select count(*) from public.payments) = 1, 'staff cannot delete payments (no delete policy)');
select pg_temp.as_admin();
do $$ begin
  delete from public.payments;
  raise exception 'FAILED: payment delete should be refused even for the database owner';
exception when object_not_in_prerequisite_state then raise notice 'ok - payments cannot be deleted even bypassing RLS';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');

update public.payments set voided_at = now(), void_reason = 'Bank reversal';
select pg_temp.expect((select status = 'sent' and amount_paid = 0 from public.invoices where id = '00000000-0000-0000-0000-0000000000d1'), 'voiding a payment restores the balance');

-- External client sees nothing internal yet ------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into public.organization_members (organization_id, user_id, role, client_id)
select id, '00000000-0000-0000-0000-0000000000a5', 'client', '00000000-0000-0000-0000-0000000000c1' from public.organizations where slug = 'rls-test-muse';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select pg_temp.expect((select count(*) from public.clients) = 0 and (select count(*) from public.tasks) = 0 and (select count(*) from public.activities) = 0,
  'client role cannot read internal operations data');

-- Last owner protection ---------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  update public.organization_members set role = 'designer' where user_id = auth.uid();
  raise exception 'FAILED: last owner demotion should be refused';
exception when check_violation then raise notice 'ok - last owner cannot be demoted';
end $$;

-- Anonymous sees nothing
select pg_temp.as_admin();
set local role anon;
select pg_temp.expect((select count(*) from public.organizations) = 0, 'anonymous users see no organizations');

rollback;
\echo 'All RLS tests passed.'
