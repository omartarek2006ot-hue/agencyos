-- =============================================================================
-- AgencyOS — Phase 4 creative studio tests (migration 0008): content planner,
-- production, media library, approvals workflow, client portal scoping and
-- media storage.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/creative_phase4.test.sql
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
-- d1 owner · d2 creative director (reviewer) · d3 designer (creative.write, no review)
-- d4 finance manager (no creative) · d5 client of C1 · d6 client of C2 · d7 outsider
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000d' || n)::uuid, 'p4-' || n || '@phase4.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 7) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select set_config('t.org', public.create_organization('Phase 4 (test)', 'p4-test', 'EGP', null)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d7');
select set_config('t.other', public.create_organization('Other P4 (test)', 'p4-test-other', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.clients (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000004c1', current_setting('t.org')::uuid, 'P4 Client One'),
  ('00000000-0000-0000-0000-0000000004c2', current_setting('t.org')::uuid, 'P4 Client Two');
insert into public.clients (id, organization_id, name) values
  ('00000000-0000-0000-0000-0000000004c9', current_setting('t.other')::uuid, 'Foreign Client');
insert into public.organization_members (organization_id, user_id, role, status, client_id)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d2', 'creative_director', 'active', null),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d3', 'designer', 'active', null),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d4', 'finance_manager', 'active', null),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d5', 'client', 'active', '00000000-0000-0000-0000-0000000004c1'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000d6', 'client', 'active', '00000000-0000-0000-0000-0000000004c2');
insert into public.projects (id, organization_id, client_id, name, kind) values
  ('00000000-0000-0000-0000-0000000004a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', 'P4 Shoot', 'project'),
  ('00000000-0000-0000-0000-0000000004a2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c2', 'P4 Other', 'project');
insert into public.project_deliverables (id, organization_id, project_id, title) values
  ('00000000-0000-0000-0000-0000000004b1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004a1', 'Hero images');

-- Content planner -----------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select pg_temp.expect_error($$insert into public.content_items (organization_id, client_id, title, platform, content_type, publish_date)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', 'x', 'instagram', 'post', '2026-12-20')$$, '42501',
  'without creative.write, content cannot be planned');
select pg_temp.expect((select count(*) = 0 from public.content_items), 'finance cannot read the content plan');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
insert into public.content_items (id, organization_id, client_id, project_id, title, platform, content_type, publish_date, assignee_id, status)
values ('00000000-0000-0000-0000-0000000004e1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1',
  '00000000-0000-0000-0000-0000000004a1', 'Launch reel', 'instagram', 'reel', '2026-12-22', '00000000-0000-0000-0000-0000000000d3', 'drafting');
select pg_temp.expect(exists(select 1 from public.content_items where id = '00000000-0000-0000-0000-0000000004e1'),
  'designers can plan content');
select pg_temp.expect_error($$insert into public.content_items (organization_id, client_id, project_id, title, platform, content_type, publish_date)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a2', 'x', 'tiktok', 'short', '2026-12-20')$$,
  '22023', 'content project must belong to the same client');
select pg_temp.expect_error($$insert into public.content_items (organization_id, client_id, title, platform, content_type, publish_date)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c9', 'x', 'tiktok', 'short', '2026-12-20')$$,
  '23503', 'content cannot point at another organization''s client');
select pg_temp.expect_error($$insert into public.content_items (organization_id, client_id, title, platform, content_type, publish_date, assignee_id)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', 'x', 'tiktok', 'short', '2026-12-20', '00000000-0000-0000-0000-0000000000d5')$$,
  '22023', 'a client cannot be assigned as the creator');
select pg_temp.expect_error($$update public.content_items set status = 'approved' where id = '00000000-0000-0000-0000-0000000004e1'$$,
  '42501', 'designers cannot mark content approved by hand');
select pg_temp.expect_error($$update public.content_items set published_url = 'javascript:alert(1)' where id = '00000000-0000-0000-0000-0000000004e1'$$,
  '23514', 'published links must be http(s)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 0 from public.content_items), 'clients cannot read content rows directly');
select pg_temp.expect((select count(*) = 0 from public.portal_content(current_setting('t.org')::uuid, '2026-12-01', '2026-12-31')),
  'clients do not see content that is still in draft');

-- Production --------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
insert into public.production_jobs (id, organization_id, client_id, project_id, deliverable_id, title, kind, starts_at, ends_at, lead_id)
values ('00000000-0000-0000-0000-0000000004f1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c2',
  '00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-0000000004b1', 'Studio shoot', 'photography',
  '2026-12-21 09:00+02', '2026-12-21 15:00+02', '00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect((select client_id = '00000000-0000-0000-0000-0000000004c1' from public.production_jobs where id = '00000000-0000-0000-0000-0000000004f1'),
  'the production client always follows its project');
select pg_temp.expect_error($$insert into public.production_jobs (organization_id, client_id, project_id, title, kind, starts_at, ends_at)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a1', 'x', 'videography',
  '2026-12-21 10:00+02', '2026-12-21 09:00+02')$$, '23514', 'a session cannot end before it starts');
select pg_temp.expect_error($$insert into public.production_jobs (organization_id, client_id, project_id, deliverable_id, title, kind)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c2', '00000000-0000-0000-0000-0000000004a2',
  '00000000-0000-0000-0000-0000000004b1', 'x', 'editing')$$, '22023', 'the linked deliverable must belong to the same project');
insert into public.production_assignments (job_id, user_id, organization_id, role_label)
values ('00000000-0000-0000-0000-0000000004f1', '00000000-0000-0000-0000-0000000000d2', current_setting('t.other')::uuid, 'Art direction');
select pg_temp.expect((select organization_id = current_setting('t.org')::uuid from public.production_assignments
  where job_id = '00000000-0000-0000-0000-0000000004f1'), 'crew rows take their organization from the job');
select pg_temp.expect_error($$insert into public.production_assignments (job_id, user_id, organization_id)
  values ('00000000-0000-0000-0000-0000000004f1', '00000000-0000-0000-0000-0000000000d6', current_setting('t.org')::uuid)$$,
  '22023', 'clients cannot be crew');
update public.production_jobs set stage = 'delivered' where id = '00000000-0000-0000-0000-0000000004f1';
select pg_temp.expect((select delivered_at is not null from public.production_jobs where id = '00000000-0000-0000-0000-0000000004f1'),
  'delivering a production stamps delivered_at');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 0 from public.production_jobs) and (select count(*) = 0 from public.production_assignments),
  'clients cannot see production schedules');

-- Media library --------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
insert into storage.objects (bucket_id, name, owner) values
  ('media', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c1/k1/hero.png', auth.uid()),
  ('media', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c1/k2/alt.png', auth.uid()),
  ('media', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c2/k3/other.png', auth.uid());
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name, owner)
  values ('media', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c9/k/x.png', auth.uid())$$,
  '42501', 'files cannot be filed under another organization''s client');
insert into public.media_assets (id, organization_id, client_id, project_id, title, tags, kind, storage_path, file_name, mime_type, size_bytes, width, height)
values
  ('00000000-0000-0000-0000-000000000501', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a1',
   'Hero', array['Hero', ' hero ', 'Winter'], 'document', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c1/k1/hero.png',
   'hero.png', 'image/png', 2048, 1600, 900),
  ('00000000-0000-0000-0000-000000000502', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', null,
   'Alt', '{}', 'image', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c1/k2/alt.png', 'alt.png', 'image/png', 1024, null, null),
  ('00000000-0000-0000-0000-000000000503', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c2', null,
   'Other', '{}', 'image', current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c2/k3/other.png', 'other.png', 'image/png', 1024, null, null);
select pg_temp.expect((select kind = 'image' and tags = array['hero', 'winter'] and uploaded_by = auth.uid()
  from public.media_assets where id = '00000000-0000-0000-0000-000000000501'),
  'media kind comes from the MIME type and tags are normalised');
select pg_temp.expect_error($$insert into public.media_assets (organization_id, client_id, title, kind, storage_path, file_name, mime_type, size_bytes)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', 'x', 'image',
  current_setting('t.org') || '/media/00000000-0000-0000-0000-0000000004c2/k3/other2.png', 'x.png', 'image/png', 10)$$,
  '22023', 'the file path must match the asset''s client');
select pg_temp.expect_error($$update public.media_assets set size_bytes = 1 where id = '00000000-0000-0000-0000-000000000501'$$,
  '55000', 'file facts cannot be rewritten');
update public.media_assets set title = 'Hero shot', tags = array['hero'] where id = '00000000-0000-0000-0000-000000000501';
select pg_temp.expect(true, 'title and tags can be edited');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select pg_temp.expect((select count(*) = 0 from public.media_assets) and (select count(*) = 0 from storage.objects where bucket_id = 'media'),
  'without creative.read, no media rows or files are visible');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 0 from public.media_assets) and (select count(*) = 0 from storage.objects where bucket_id = 'media'),
  'clients see no media before it is sent to them');

-- Approvals ------------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select pg_temp.expect_error($$select public.submit_approval('00000000-0000-0000-0000-0000000004a1', 'x', null, 'client', null, null, null, null,
  array['00000000-0000-0000-0000-000000000501']::uuid[])$$, '42501', 'without creative.write, nothing can be submitted');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_error($$select public.submit_approval('00000000-0000-0000-0000-0000000004a1', 'x', null, 'client', null, null, null, null, '{}')$$,
  '22023', 'a request needs files or a content item');
select pg_temp.expect_error($$select public.submit_approval('00000000-0000-0000-0000-0000000004a1', 'x', null, 'client', null, null, null, null,
  array['00000000-0000-0000-0000-000000000503']::uuid[])$$, '22023', 'files from another client cannot be attached');
select pg_temp.expect_error($$insert into public.approval_requests (organization_id, client_id, project_id, title)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004a1', 'x')$$,
  '42501', 'approval requests cannot be written directly');
select set_config('t.req', public.submit_approval('00000000-0000-0000-0000-0000000004a1', 'Hero selects', 'Pick one', 'client', '2026-12-24',
  '00000000-0000-0000-0000-0000000004b1', '00000000-0000-0000-0000-0000000004e1', 'First pass',
  array['00000000-0000-0000-0000-000000000501']::uuid[])::text, true);
select pg_temp.expect((select status = 'pending' and current_round = 1 and submitted_by = auth.uid() from public.approval_requests
  where id = current_setting('t.req')::uuid), 'submitting opens round 1');
select pg_temp.as_admin();
select pg_temp.expect((select status = 'in_review' from public.project_deliverables where id = '00000000-0000-0000-0000-0000000004b1')
  and (select status = 'in_review' from public.content_items where id = '00000000-0000-0000-0000-0000000004e1'),
  'linked deliverable and content move to in review');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'approved', null, false)$$,
  '42501', 'designers can comment but cannot approve');
select public.decide_approval(current_setting('t.req')::uuid, 'comment', 'Internal: second option is softer', true);
select pg_temp.expect_error($$delete from public.media_assets where id = '00000000-0000-0000-0000-000000000501'$$,
  '23503', 'files under review cannot be deleted');

-- Client sees the request, the file and non-internal history; not other clients' work.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 1 from public.approval_requests), 'the client sees their client-facing request');
select pg_temp.expect((select count(*) = 1 from public.media_assets) and (select count(*) = 1 from storage.objects where bucket_id = 'media'),
  'the client can open exactly the files sent for review');
select pg_temp.expect((select count(*) = 0 from public.approval_decisions where internal_only), 'clients never see internal notes');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'comment', 'hi', true)$$,
  '42501', 'clients cannot post internal notes');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'changes_requested', '', false)$$,
  '22023', 'requesting changes needs an explanation');
select public.decide_approval(current_setting('t.req')::uuid, 'changes_requested', 'Warmer colour grade please', false);
select pg_temp.expect((select status = 'changes_requested' from public.approval_requests), 'the client can request changes');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'approved', null, false)$$,
  '55000', 'a decided round cannot be decided again');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d6');
select pg_temp.expect((select count(*) = 0 from public.approval_requests) and (select count(*) = 0 from public.media_assets),
  'another client sees none of it');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'approved', null, false)$$,
  '42501', 'another client cannot decide it');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d7');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'comment', 'x', false)$$,
  '42501', 'outsiders cannot comment');

-- Revision round, self-approval guard, recorded-for-client decisions.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
select pg_temp.expect_error($$select public.resubmit_approval(current_setting('t.req')::uuid, 'v2', array['00000000-0000-0000-0000-000000000503']::uuid[])$$,
  '22023', 'revisions only take this client''s files');
select public.resubmit_approval(current_setting('t.req')::uuid, 'Warmer grade', array['00000000-0000-0000-0000-000000000502']::uuid[]);
select pg_temp.expect((select status = 'pending' and current_round = 2 from public.approval_requests where id = current_setting('t.req')::uuid)
  and (select count(*) = 2 from public.approval_rounds where request_id = current_setting('t.req')::uuid),
  'resubmitting opens round 2 and keeps round 1');
select pg_temp.expect_error($$select public.resubmit_approval(current_setting('t.req')::uuid, 'v3', array['00000000-0000-0000-0000-000000000502']::uuid[])$$,
  '55000', 'a pending request cannot be resubmitted');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req')::uuid, 'approved', null, false)$$,
  '42501', 'nobody approves their own submission');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select public.decide_approval(current_setting('t.req')::uuid, 'approved', 'Client approved by phone', false);
select pg_temp.expect((select status = 'approved' and decided_at is not null from public.approval_requests where id = current_setting('t.req')::uuid)
  and (select recorded_for_client and not by_client from public.approval_decisions where kind = 'approved'),
  'a reviewer can record an approval on the client''s behalf, and it is marked as such');
select pg_temp.as_admin();
select pg_temp.expect((select status = 'approved' from public.project_deliverables where id = '00000000-0000-0000-0000-0000000004b1')
  and (select status = 'approved' from public.content_items where id = '00000000-0000-0000-0000-0000000004e1'),
  'approval syncs the deliverable and content');
select pg_temp.expect_error($$update public.approval_decisions set comment = 'edited'$$, '55000', 'decisions are immutable');
select pg_temp.expect(exists(select 1 from public.activities where entity_type = 'approval' and required_permission = 'creative.read'),
  'approval activity is limited to creative.read');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 1 from public.portal_content(current_setting('t.org')::uuid, '2026-12-01', '2026-12-31'))
  and (select count(*) = 0 from public.content_items), 'clients see their content once approved, through the portal only');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d6');
select pg_temp.expect((select count(*) = 0 from public.portal_content(current_setting('t.org')::uuid, '2026-01-01', '2026-12-31')),
  'other clients do not see it');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 2 from public.media_assets), 'files from every round stay visible to the client');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_error($$select public.withdraw_approval(current_setting('t.req')::uuid)$$, '55000', 'decided requests cannot be withdrawn');

-- Internal audience requests stay internal.
select set_config('t.req2', public.submit_approval('00000000-0000-0000-0000-0000000004a1', 'Internal check', null, 'internal', null, null, null, null,
  array['00000000-0000-0000-0000-000000000502']::uuid[])::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select count(*) = 1 from public.approval_requests), 'clients do not see internal reviews');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req2')::uuid, 'approved', null, false)$$,
  '42501', 'clients cannot decide internal reviews');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select public.withdraw_approval(current_setting('t.req2')::uuid);
select pg_temp.expect((select status = 'withdrawn' from public.approval_requests where id = current_setting('t.req2')::uuid),
  'open requests can be withdrawn');
select pg_temp.expect_error($$select public.decide_approval(current_setting('t.req2')::uuid, 'comment', 'x', false)$$,
  '55000', 'withdrawn requests are closed');

-- Portal functions ----------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5');
select pg_temp.expect((select (s->'client'->>'name') = 'P4 Client One' and jsonb_array_length(s->'projects') = 1
    and (s->'projects'->0->>'deliverables_done')::int = 1
  from public.portal_summary(current_setting('t.org')::uuid) s), 'portal summary shows only the client''s own projects');
select pg_temp.expect((select count(*) = 0 from public.portal_invoices(current_setting('t.org')::uuid)), 'portal lists no draft invoices');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_error($$select public.portal_summary(current_setting('t.org')::uuid)$$, '42501', 'staff cannot call portal functions');
select pg_temp.expect_error($$select public.approval_sync_links(r) from public.approval_requests r limit 1$$, '42501',
  'internal approval helpers are not callable');

rollback;
\echo 'All Phase 4 creative studio tests passed.'
