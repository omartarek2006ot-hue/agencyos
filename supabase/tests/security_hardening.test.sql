-- =============================================================================
-- AgencyOS — regression tests for the QA security hardening (migration 0005).
-- Each block reproduces an exploit found during QA and asserts it is blocked.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security_hardening.test.sql
-- Runs in a transaction that is rolled back; works on empty or seeded databases.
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
-- b1 owner · b2 operations manager · b3 designer · b4 finance · b5 second owner
-- b6 outsider (other org) · b7 no organization · b8 suspended designer
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000b' || n)::uuid, 'qa' || n || '@hardening.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 8) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select set_config('t.org', public.create_organization('Hardening (test)', 'qa-hardening', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.organization_members (organization_id, user_id, role, status)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000b2', 'operations_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000b3', 'designer', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000b4', 'finance_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000b8', 'designer', 'suspended');
insert into public.clients (id, organization_id, name)
values ('00000000-0000-0000-0000-0000000000e1', current_setting('t.org')::uuid, 'QA Client');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b6');
select set_config('t.other', public.create_organization('Other (test)', 'qa-hardening-other', 'USD', null)::text, true);
select pg_temp.as_admin();
insert into public.clients (id, organization_id, name)
values ('00000000-0000-0000-0000-0000000000e2', current_setting('t.other')::uuid, 'Foreign Client');

-- QA-1 Profile email cannot be spoofed; auth email changes still sync ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
update public.profiles set email = 'qa1@hardening.test', full_name = 'Designer' where id = auth.uid();
select pg_temp.expect((select email = 'qa3@hardening.test' and full_name = 'Designer' from public.profiles where id = auth.uid()),
  'QA-1 a user cannot change their profile email (other fields still editable)');
select pg_temp.as_admin();
update auth.users set email = 'renamed@hardening.test' where id = '00000000-0000-0000-0000-0000000000b3';
select pg_temp.expect((select email = 'renamed@hardening.test' from public.profiles where id = '00000000-0000-0000-0000-0000000000b3'),
  'QA-1 auth email changes are mirrored to the profile');

-- QA-2 Membership hijack and owner escalation ---------------------------------
-- Give the operations manager users.manage inside this transaction so the
-- owner-only guards are tested independently of RLS.
insert into public.role_permissions (role, permission) values ('operations_manager', 'users.manage') on conflict do nothing;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_error(
  $$update public.organization_members set user_id = '00000000-0000-0000-0000-0000000000b2' where user_id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', 'QA-2 a membership cannot be reassigned to another user (owner hijack)');
select pg_temp.expect_error(
  format($$update public.organization_members set organization_id = %L where user_id = '00000000-0000-0000-0000-0000000000b3'$$, current_setting('t.other')),
  '42501', 'QA-2 a membership cannot be moved to another organization');
select pg_temp.expect_error(
  $$update public.organization_members set role = 'designer' where user_id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', 'QA-2 a non-owner cannot demote an owner');
select pg_temp.expect_error(
  $$update public.organization_members set role = 'owner' where user_id = '00000000-0000-0000-0000-0000000000b3'$$,
  '42501', 'QA-2 a non-owner cannot promote someone to owner');
select pg_temp.expect_error(
  format($$insert into public.organization_members (organization_id, user_id, role) values (%L, '00000000-0000-0000-0000-0000000000b5', 'owner')$$, current_setting('t.org')),
  '42501', 'QA-2 a non-owner cannot insert an owner membership');

-- An owner can add a second owner; a non-owner still cannot remove them.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into public.organization_members (organization_id, user_id, role)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000b5', 'owner');
select pg_temp.expect(public.current_member_role(current_setting('t.org')::uuid) = 'owner', 'QA-2 an owner can grant the owner role');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_error(
  $$delete from public.organization_members where user_id = '00000000-0000-0000-0000-0000000000b5'$$,
  '42501', 'QA-2 a non-owner cannot remove an owner');

-- Without users.manage, roles and status are untouchable.
select pg_temp.as_admin();
delete from public.role_permissions where role = 'operations_manager' and permission = 'users.manage';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
-- (Members may update their own row for availability since 0006; the role guard rejects the rest.)
select pg_temp.expect_error($$update public.organization_members set role = 'creative_director' where user_id = auth.uid()$$,
  '42501', 'QA-2 changing your own role is rejected');
select pg_temp.as_admin();
select pg_temp.expect((select role = 'designer' from public.organization_members where user_id = '00000000-0000-0000-0000-0000000000b3'),
  'QA-2 a member cannot change their own role');

-- QA-3 Portal membership must point at a client of the same organization ------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_error(
  format($$insert into public.organization_members (organization_id, user_id, role, client_id) values (%L, '00000000-0000-0000-0000-0000000000b7', 'client', '00000000-0000-0000-0000-0000000000e2')$$, current_setting('t.org')),
  '23503', 'QA-3 a portal user cannot be linked to another tenant''s client');

-- QA-4 Records cannot move between organizations -------------------------------
select pg_temp.as_admin();
select pg_temp.expect_error(
  format($$update public.clients set organization_id = %L where id = '00000000-0000-0000-0000-0000000000e1'$$, current_setting('t.other')),
  '42501', 'QA-4 organization_id is immutable even for privileged writers');

-- QA-5 Activity feed respects module permissions --------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
insert into public.invoices (id, organization_id, client_id, currency, due_date)
values ('00000000-0000-0000-0000-0000000000f1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e1', 'EGP', current_date + 30);
select pg_temp.expect((select count(*) from public.activities where entity_type = 'invoice' and organization_id = current_setting('t.org')::uuid) >= 1,
  'QA-5 finance sees invoice activity');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect((select count(*) from public.activities where entity_type in ('invoice', 'payment')) = 0,
  'QA-5 a designer does not see invoice or payment activity');
select pg_temp.expect((select count(*) from public.activities where entity_type = 'client' and organization_id = current_setting('t.org')::uuid) = 0
                      or public.has_permission(current_setting('t.org')::uuid, 'clients.read'),
  'QA-5 client activity only visible with clients.read');

-- QA-6 Forged invoices and invalid status transitions ---------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
insert into public.invoices (id, organization_id, client_id, currency, due_date, status, total, amount_paid, subtotal)
values ('00000000-0000-0000-0000-0000000000f2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000e1', 'EGP', current_date + 30,
        'paid', 100000, 100000, 100000);
select pg_temp.expect((select status = 'draft' and total = 0 and amount_paid = 0 and subtotal = 0 from public.invoices where id = '00000000-0000-0000-0000-0000000000f2'),
  'QA-6 a new invoice cannot be inserted as paid or with forged totals');
select pg_temp.expect_error(
  $$update public.invoices set status = 'paid' where id = '00000000-0000-0000-0000-0000000000f2'$$,
  '55000', 'QA-6 a draft cannot jump straight to paid');
update public.invoices set status = 'cancelled', cancel_reason = 'Test' where id = '00000000-0000-0000-0000-0000000000f2';
select pg_temp.expect_error(
  $$update public.invoices set status = 'sent' where id = '00000000-0000-0000-0000-0000000000f2'$$,
  '55000', 'QA-6 a cancelled invoice cannot be reopened');

-- QA-7 Internal functions are not callable from the API --------------------------
select pg_temp.expect_error(
  $$select public.recalculate_invoice('00000000-0000-0000-0000-0000000000f1')$$,
  '42501', 'QA-7 recalculate_invoice is not executable by authenticated users');
select pg_temp.as_admin();
set local role anon;
select pg_temp.expect_error($$select public.create_organization('x', 'x', 'EGP', null)$$, '42501', 'QA-7 anon cannot call create_organization');
select pg_temp.expect_error(format($$select public.dashboard_summary(%L, current_date - 1, current_date)$$, current_setting('t.org')),
  '42501', 'QA-7 anon cannot call dashboard_summary');
select pg_temp.expect_error($$select public.onboarding_status()$$, '42501', 'QA-7 anon cannot call onboarding_status');

-- QA-8 refresh_overdue_invoices requires invoices.read ----------------------------
select pg_temp.as_admin();
update public.invoices set status = 'sent' where id = '00000000-0000-0000-0000-0000000000f1';
-- issue_date/due_date are backdated by the admin to make the invoice overdue.
alter table public.invoices disable trigger user;
update public.invoices set issue_date = current_date - 40, due_date = current_date - 10 where id = '00000000-0000-0000-0000-0000000000f1';
alter table public.invoices enable trigger user;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect(public.refresh_overdue_invoices(current_setting('t.org')::uuid) = 0, 'QA-8 a designer cannot trigger invoice status changes');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select pg_temp.expect(public.refresh_overdue_invoices(current_setting('t.org')::uuid) = 1, 'QA-8 finance refresh marks the overdue invoice');
select pg_temp.expect((select status = 'overdue' from public.invoices where id = '00000000-0000-0000-0000-0000000000f1'), 'QA-8 invoice is now overdue');

-- QA-9 onboarding_status --------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b7');
select pg_temp.expect((select public.onboarding_status() = '{"has_membership": false, "suspended": false, "can_create": true}'::jsonb),
  'QA-9 a user without an organization may create one when multi-org is on');
select pg_temp.as_admin();
update public.platform_settings set allow_multi_org = false;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b7');
select pg_temp.expect((select (public.onboarding_status() ->> 'can_create')::boolean = false),
  'QA-9 creation is not offered on a single-organization deployment');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b8');
select pg_temp.expect((select (public.onboarding_status() ->> 'suspended')::boolean), 'QA-9 suspended members are reported as suspended');
select pg_temp.expect((select count(*) from public.clients) = 0, 'QA-9 suspended members read no data');

-- QA-10 dashboard_summary -------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect((select public.dashboard_summary(current_setting('t.org')::uuid, current_date - 30, current_date) ->> 'timezone') is not null,
  'QA-10 dashboard reports the organization time zone');
select pg_temp.expect_error(format($$select public.dashboard_summary(%L, current_date, current_date - 1)$$, current_setting('t.org')),
  '22023', 'QA-10 reversed date range refused');
select pg_temp.expect_error(format($$select public.dashboard_summary(%L, current_date - 4000, current_date)$$, current_setting('t.org')),
  '22023', 'QA-10 date range longer than five years refused');
select pg_temp.expect_error(format($$select public.dashboard_summary(%L, current_date - 30, current_date)$$, current_setting('t.other')),
  '42501', 'QA-10 dashboard of another organization refused');

rollback;
\echo 'All security hardening tests passed.'
