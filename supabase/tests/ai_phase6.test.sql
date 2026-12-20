-- =============================================================================
-- AgencyOS — Phase 6 AI assistant tests (migration 0010): conversations are
-- private to their author, only the server writes messages, messages are
-- immutable, and usage totals are for users.manage only.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ai_phase6.test.sql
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
-- f1 owner · f2 account manager (ai.use) · f3 designer (no ai.use) · f4 outsider
insert into auth.users (id, email, aud, role, instance_id)
select ('00000000-0000-0000-0000-0000000000f' || n)::uuid, 'p6-' || n || '@phase6.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000'
from generate_series(1, 4) n;

update public.platform_settings set allow_multi_org = true;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select set_config('t.org', public.create_organization('Phase 6 (test)', 'p6-test', 'EGP', null)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select set_config('t.other', public.create_organization('Other P6 (test)', 'p6-test-other', 'EGP', null)::text, true);
select pg_temp.as_admin();
insert into public.organization_members (organization_id, user_id, role, status)
values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'account_manager', 'active'),
       (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f3', 'designer', 'active');

-- The server (service role) writes conversations and messages.
insert into public.ai_conversations (id, organization_id, user_id, title) values
  ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'Account manager chat'),
  ('00000000-0000-0000-0000-0000000006a2', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'Owner chat');
insert into public.ai_messages (conversation_id, organization_id, user_id, role, content) values
  ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'user', 'How are we doing?');
insert into public.ai_messages (conversation_id, organization_id, user_id, role, content, api_messages, sources, model, input_tokens, output_tokens)
values ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'assistant',
        'Fine.', '[{"role":"assistant","content":[{"type":"text","text":"Fine."}]}]', '[{"tool":"agency_overview"}]', 'claude-opus-5-5', 120, 30);

-- Integrity --------------------------------------------------------------------
select pg_temp.expect_error($$insert into public.ai_messages (conversation_id, organization_id, user_id, role, content)
  values ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f1', 'user', 'x')$$,
  '23514', 'a message must belong to the conversation''s user');
select pg_temp.expect_error($$insert into public.ai_messages (conversation_id, organization_id, user_id, role, content)
  values ('00000000-0000-0000-0000-0000000006a1', current_setting('t.other')::uuid, '00000000-0000-0000-0000-0000000000f2', 'user', 'x')$$,
  '23514', 'a message must belong to the conversation''s organization');
select pg_temp.expect_error($$insert into public.ai_messages (conversation_id, organization_id, user_id, role, content, api_messages)
  values ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'user', 'x', '[]')$$,
  '23514', 'user messages carry no API content');
select pg_temp.expect_error($$update public.ai_messages set content = 'edited' where conversation_id = '00000000-0000-0000-0000-0000000006a1'$$,
  '55000', 'messages cannot be edited, even by the server');

-- Privacy ----------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect((select count(*) from public.ai_conversations) = 1, 'a user sees only their own conversations');
select pg_temp.expect((select count(*) from public.ai_messages) = 2, 'and their own messages');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.expect((select count(*) from public.ai_conversations) = 1
  and (select count(*) from public.ai_messages) = 0, 'the owner cannot read another member''s conversation');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.expect((select count(*) from public.ai_conversations) = 0, 'outsiders see nothing');

-- Writes through the API -------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_error($$insert into public.ai_conversations (organization_id, user_id, title)
  values (current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'Direct')$$, '42501', 'users cannot create conversations directly');
select pg_temp.expect_error($$insert into public.ai_messages (conversation_id, organization_id, user_id, role, content)
  values ('00000000-0000-0000-0000-0000000006a1', current_setting('t.org')::uuid, '00000000-0000-0000-0000-0000000000f2', 'assistant', 'Fake answer')$$,
  '42501', 'users cannot plant an assistant message');
select pg_temp.expect_error($$update public.ai_conversations set user_id = '00000000-0000-0000-0000-0000000000f1'
  where id = '00000000-0000-0000-0000-0000000006a1'$$, '42501', 'users cannot move a conversation to someone else');
update public.ai_conversations set title = 'Renamed' where id = '00000000-0000-0000-0000-0000000006a1';
select pg_temp.expect((select title from public.ai_conversations where id = '00000000-0000-0000-0000-0000000006a1') = 'Renamed',
  'users can rename their own conversation');
update public.ai_conversations set title = 'Hijacked' where id = '00000000-0000-0000-0000-0000000006a2';
delete from public.ai_conversations where id = '00000000-0000-0000-0000-0000000006a2';
select pg_temp.as_admin();
select pg_temp.expect((select title from public.ai_conversations where id = '00000000-0000-0000-0000-0000000006a2') = 'Owner chat',
  'nobody can rename or delete another member''s conversation');

-- Losing access ----------------------------------------------------------------
update public.organization_members set role = 'designer'
where organization_id = current_setting('t.org')::uuid and user_id = '00000000-0000-0000-0000-0000000000f2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect((select count(*) from public.ai_messages) = 0, 'conversations are hidden once the role loses ai.use');
select pg_temp.as_admin();
update public.organization_members set role = 'account_manager'
where organization_id = current_setting('t.org')::uuid and user_id = '00000000-0000-0000-0000-0000000000f2';

-- Usage summary ----------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.expect((select questions = 1 and answers = 1 and input_tokens = 120 and output_tokens = 30
  from public.ai_usage_summary(current_setting('t.org')::uuid, now() - interval '1 day', now() + interval '1 minute')
  where user_id = '00000000-0000-0000-0000-0000000000f2'), 'the owner sees usage counts and tokens');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_error($$select * from public.ai_usage_summary(current_setting('t.org')::uuid, now() - interval '1 day', now())$$,
  '42501', 'members without users.manage cannot see usage');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.expect_error($$select * from public.ai_usage_summary(current_setting('t.org')::uuid, now() - interval '1 day', now())$$,
  '42501', 'outsiders cannot see usage');

-- Deleting a conversation removes its messages --------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
delete from public.ai_conversations where id = '00000000-0000-0000-0000-0000000006a1';
select pg_temp.as_admin();
select pg_temp.expect((select count(*) from public.ai_messages where conversation_id = '00000000-0000-0000-0000-0000000006a1') = 0,
  'deleting a conversation deletes its messages');

\echo 'All Phase 6 AI assistant tests passed.'
rollback;
