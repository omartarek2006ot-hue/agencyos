-- =============================================================================
-- AgencyOS — Phase 2 operations tests (migration 0006): team self-service,
-- profile images, milestones/deliverables, comments, attachments, Storage
-- policies, calendar and financial summary permissions.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/operations_phase2.test.sql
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
-- c1 owner · c2 operations manager · c3 designer · c4 finance manager
-- c5 photographer · c6 outsider (other organization)
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000c' || n)::uuid, 'p2-' || n || '@phase2.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 6) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select set_config('t.org', public.create_organization('Phase 2 (test)', 'p2-test', 'EGP', null)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c6');
select set_config('t.other', public.create_organization('Other (test)', 'p2-test-other', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.organization_members (organization_id, user_id, role, status)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c2', 'operations_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c3', 'designer', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c4', 'finance_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c5', 'photographer', 'active');
insert into public.clients (id, organization_id, name)
values ('00000000-0000-0000-0000-0000000000d1', current_setting('t.org')::uuid, 'P2 Client');
insert into public.projects (id, organization_id, client_id, name)
values ('00000000-0000-0000-0000-0000000000d2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d1', 'P2 Project');
insert into public.tasks (id, organization_id, project_id, title)
values ('00000000-0000-0000-0000-0000000000d3', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d2', 'P2 Task');

-- Team: availability is self-service; everything else needs team.manage ------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
update public.organization_members set availability = 'on_leave', availability_note = 'Holiday'
where user_id = auth.uid() and organization_id = current_setting('t.org')::uuid;
select pg_temp.expect((select availability = 'on_leave' and not is_available from public.organization_members
  where user_id = auth.uid() and organization_id = current_setting('t.org')::uuid),
  'a member can set their own availability (is_available follows it)');
select pg_temp.expect_error($$update public.organization_members set job_title = 'Art Director'
  where user_id = auth.uid() and organization_id = current_setting('t.org')::uuid$$, '42501',
  'a member cannot change their own job title or capacity');
with u as (update public.organization_members set availability = 'unavailable'
  where user_id = '00000000-0000-0000-0000-0000000000c5' returning 1)
select pg_temp.expect((select count(*) = 0 from u), 'a member cannot change someone else''s availability');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
update public.organization_members set job_title = 'Lead Designer', weekly_capacity_hours = 32, availability = 'available'
where user_id = '00000000-0000-0000-0000-0000000000c3';
select pg_temp.expect((select job_title = 'Lead Designer' and weekly_capacity_hours = 32 and available_from is null
  from public.organization_members where user_id = '00000000-0000-0000-0000-0000000000c3'),
  'team.manage can edit a member''s job details and availability');
select pg_temp.expect_error($$update public.organization_members set role = 'owner'
  where user_id = '00000000-0000-0000-0000-0000000000c3'$$, '42501',
  'team.manage cannot change roles (users.manage only)');

-- Profile images ---------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_error($$update public.profiles set avatar_url = 'https://evil.example/pixel.gif' where id = auth.uid()$$, '22023',
  'profile images cannot point at arbitrary URLs');
update public.profiles set avatar_url = 'http://127.0.0.1:54321/storage/v1/object/public/brand-assets/'
  || current_setting('t.org') || '/avatars/' || auth.uid() || '/a.png' where id = auth.uid();
select pg_temp.expect((select avatar_url like '%/avatars/%' from public.profiles where id = auth.uid()),
  'a member can set an uploaded profile image');
select pg_temp.expect_error($$select public.set_member_avatar(current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c5',
  'http://127.0.0.1:54321/storage/v1/object/public/brand-assets/' || current_setting('t.org') || '/avatars/00000000-0000-0000-0000-0000000000c5/a.png')$$,
  '42501', 'without team.manage, set_member_avatar refuses someone else''s image');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select public.set_member_avatar(current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c5',
  'http://127.0.0.1:54321/storage/v1/object/public/brand-assets/' || current_setting('t.org') || '/avatars/00000000-0000-0000-0000-0000000000c5/b.webp');
select pg_temp.expect((select avatar_url like '%0000c5/b.webp' from public.profiles where id = '00000000-0000-0000-0000-0000000000c5'),
  'team.manage can set a member''s profile image');
select pg_temp.expect_error($$select public.set_member_avatar(current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c5',
  'http://127.0.0.1:54321/storage/v1/object/public/brand-assets/' || current_setting('t.other') || '/avatars/00000000-0000-0000-0000-0000000000c5/x.png')$$,
  '22023', 'set_member_avatar refuses images stored in another organization');
select pg_temp.expect_error($$select public.set_member_avatar(current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000c6', null)$$,
  'P0002', 'set_member_avatar refuses people outside the organization');

-- Milestones and deliverables ---------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_error($$insert into public.project_milestones (organization_id, project_id, title)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d2', 'Nope')$$, '42501',
  'without projects.write, milestones cannot be added');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
insert into public.project_milestones (organization_id, project_id, title) values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d2', 'Kick-off');
insert into public.project_deliverables (id, organization_id, project_id, title, quantity)
values ('00000000-0000-0000-0000-0000000000d4', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d2', 'Reel', 2);
update public.project_deliverables set status = 'delivered' where id = '00000000-0000-0000-0000-0000000000d4';
select pg_temp.expect((select delivered_at is not null from public.project_deliverables where id = '00000000-0000-0000-0000-0000000000d4'),
  'delivering a deliverable stamps delivered_at');
select pg_temp.expect_error($$insert into public.project_milestones (organization_id, project_id, title)
  values (current_setting('t.other')::uuid, '00000000-0000-0000-0000-0000000000d2', 'Cross-org')$$, '23503',
  'milestones cannot be attached across organizations');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect((select count(*) = 1 from public.project_milestones where project_id = '00000000-0000-0000-0000-0000000000d2'),
  'project readers can see milestones');
select pg_temp.expect((select count(*) = 1 from public.activities where entity_type = 'milestone' and required_permission = 'projects.read'),
  'milestone activity is gated by projects.read');

-- Comments ---------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
insert into public.comments (id, organization_id, task_id, author_id, body)
values ('00000000-0000-0000-0000-0000000000d5', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d3', auth.uid(), 'First!');
select pg_temp.expect_error($$insert into public.comments (organization_id, task_id, author_id, body)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000c5', 'Impersonated')$$,
  '42501', 'comments cannot be posted as someone else');
update public.comments set body = 'First (edited)' where id = '00000000-0000-0000-0000-0000000000d5';
select pg_temp.expect((select body = 'First (edited)' and edited_at is not null from public.comments where id = '00000000-0000-0000-0000-0000000000d5'),
  'authors can edit their comment (edited_at is set)');
select pg_temp.expect_error($$update public.comments set task_id = null, project_id = '00000000-0000-0000-0000-0000000000d2'
  where id = '00000000-0000-0000-0000-0000000000d5'$$, '42501', 'a comment cannot be moved to another thread');
select pg_temp.expect((select count(*) >= 1 from public.activities where entity_type = 'comment' and required_permission = 'tasks.read'
  and project_id = '00000000-0000-0000-0000-0000000000d2'), 'task comment activity is gated by tasks.read and linked to the task''s project');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c5');
with u as (update public.comments set body = 'hijack' where id = '00000000-0000-0000-0000-0000000000d5' returning 1)
select pg_temp.expect((select count(*) = 0 from u), 'other people cannot edit a comment');
with x as (delete from public.comments where id = '00000000-0000-0000-0000-0000000000d5' returning 1)
select pg_temp.expect((select count(*) = 0 from x), 'without tasks.delete, other people cannot delete a comment');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c6');
select pg_temp.expect((select count(*) = 0 from public.comments), 'outsiders cannot read comments');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
with x as (delete from public.comments where id = '00000000-0000-0000-0000-0000000000d5' returning 1)
select pg_temp.expect((select count(*) = 1 from x), 'moderators (tasks.delete) can delete a comment');

-- Attachments --------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
insert into public.attachments (id, organization_id, task_id, storage_path, file_name, size_bytes, uploaded_by)
values ('00000000-0000-0000-0000-0000000000d6', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d3',
        current_setting('t.org') || '/tasks/00000000-0000-0000-0000-0000000000d3/u1/brief.pdf', 'brief.pdf', 1200, auth.uid());
select pg_temp.expect(exists(select 1 from public.attachments where id = '00000000-0000-0000-0000-0000000000d6'), 'task writers can attach files to a task');
select pg_temp.expect_error($$insert into public.attachments (organization_id, task_id, storage_path, file_name, size_bytes, uploaded_by)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d3',
          current_setting('t.other') || '/tasks/00000000-0000-0000-0000-0000000000d3/u2/x.pdf', 'x.pdf', 10, auth.uid())$$,
  '22023', 'attachment paths must match their organization and record');
select pg_temp.expect_error($$insert into public.attachments (organization_id, client_id, storage_path, file_name, size_bytes, uploaded_by)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d1',
          current_setting('t.org') || '/clients/00000000-0000-0000-0000-0000000000d1/u3/x.pdf', 'x.pdf', 10, auth.uid())$$,
  '42501', 'without clients.write, files cannot be attached to a client');
with u as (update public.attachments set file_name = 'renamed.pdf' where id = '00000000-0000-0000-0000-0000000000d6' returning 1)
select pg_temp.expect((select count(*) = 0 from u), 'users cannot modify attachments (no update policy)');
select pg_temp.as_admin();
select pg_temp.expect_error($$update public.attachments set file_name = 'renamed.pdf' where id = '00000000-0000-0000-0000-0000000000d6'$$,
  '55000', 'attachments are immutable even for privileged roles');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c6');
select pg_temp.expect((select count(*) = 0 from public.attachments), 'outsiders cannot list attachments');

-- Storage objects ------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
insert into storage.objects (bucket_id, name, owner)
values ('attachments', current_setting('t.org') || '/tasks/00000000-0000-0000-0000-0000000000d3/u1/brief.pdf', auth.uid());
select pg_temp.expect(exists(select 1 from storage.objects where bucket_id = 'attachments' and name like '%/u1/brief.pdf'), 'storage: task writers can upload task files');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner)
  values ('attachments', current_setting('t.org') || '/clients/00000000-0000-0000-0000-0000000000d1/u3/x.pdf', auth.uid())$$,
  '42501', 'storage: without clients.write, client files cannot be uploaded');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner)
  values ('attachments', current_setting('t.other') || '/tasks/00000000-0000-0000-0000-0000000000d3/u9/x.pdf', auth.uid())$$,
  '42501', 'storage: files cannot be uploaded into another organization''s folder');
insert into storage.objects (bucket_id, name, owner)
values ('brand-assets', current_setting('t.org') || '/avatars/' || auth.uid() || '/me.png', auth.uid());
select pg_temp.expect(exists(select 1 from storage.objects where bucket_id = 'brand-assets' and name like '%/me.png'), 'storage: members can upload their own profile image');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner)
  values ('brand-assets', current_setting('t.org') || '/avatars/00000000-0000-0000-0000-0000000000c5/x.png', auth.uid())$$,
  '42501', 'storage: without team.manage, other people''s profile images cannot be uploaded');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner)
  values ('brand-assets', current_setting('t.org') || '/logos/00000000-0000-0000-0000-0000000000d1/l.png', auth.uid())$$,
  '42501', 'storage: without clients.write, client logos cannot be uploaded');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c6');
select pg_temp.expect((select count(*) = 0 from storage.objects where bucket_id = 'attachments' and name like current_setting('t.org') || '/%'),
  'storage: outsiders cannot read another organization''s files');

-- Calendar and financial summaries ------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_error($$insert into public.calendar_events (organization_id, title, starts_at)
  values (current_setting('t.org')::uuid, 'Designer event', now())$$, '42501',
  'without calendar.write, events cannot be created');
select pg_temp.expect((select (public.client_financial_summary('00000000-0000-0000-0000-0000000000d1')->>'invoice_count')::int = 0),
  'financial summaries return no invoice data without invoices.read');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c5');
insert into public.calendar_events (organization_id, title, starts_at, type)
values (current_setting('t.org')::uuid, 'Shoot', now(), 'photo_session');
select pg_temp.expect(exists(select 1 from public.calendar_events where title = 'Shoot' and organization_id = current_setting('t.org')::uuid), 'photographers (calendar.write) can schedule events');

rollback;
\echo 'All Phase 2 operations tests passed.'
