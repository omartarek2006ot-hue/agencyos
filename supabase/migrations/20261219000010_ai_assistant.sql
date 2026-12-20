-- =============================================================================
-- Phase 6: AI Assistant
--   * Conversations and their messages, private to the user who wrote them.
--   * Messages are written only by the server (service role) after it has checked
--     the user's session and permissions, so nobody can plant a fake assistant
--     answer or fake tool result in a conversation through the API.
--   * Each assistant message records which AgencyOS data it read (sources), any
--     figures in the answer that could not be matched to that data (unverified),
--     the model used and token usage.
--   * Owners and users with users.manage can see usage totals per member, never
--     the conversations themselves.
-- =============================================================================

create type public.ai_message_role as enum ('user', 'assistant');
create type public.ai_message_status as enum ('complete', 'error', 'refused', 'truncated', 'limit');

create table public.ai_conversations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  title           text not null default 'New conversation' check (char_length(title) between 1 and 120),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index ai_conversations_user_idx on public.ai_conversations(organization_id, user_id, updated_at desc);
create trigger ai_conversations_updated_at before update on public.ai_conversations
  for each row execute function public.set_updated_at();

create table public.ai_messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            public.ai_message_role not null,
  -- What the person sees.
  content         text not null default '' check (char_length(content) <= 100000),
  -- The exact API messages of this turn (assistant blocks, tool calls and tool
  -- results), replayed unchanged on the next turn. Null for user messages.
  api_messages    jsonb check (api_messages is null or jsonb_typeof(api_messages) = 'array'),
  -- Tools called this turn: [{tool, input, summary, permission}]
  sources         jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array'),
  -- Figures in the answer that do not appear in the data read this turn.
  unverified      jsonb not null default '[]'::jsonb check (jsonb_typeof(unverified) = 'array'),
  status          public.ai_message_status not null default 'complete',
  error           text check (error is null or char_length(error) <= 2000),
  model           text,
  input_tokens    integer not null default 0 check (input_tokens >= 0),
  output_tokens   integer not null default 0 check (output_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  created_at      timestamptz not null default now()
);
create index ai_messages_conversation_idx on public.ai_messages(conversation_id, id);
create index ai_messages_usage_idx on public.ai_messages(organization_id, user_id, created_at);

/** A message must belong to its conversation's organization and user. */
create or replace function public.ai_messages_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select organization_id, user_id into c from public.ai_conversations where id = new.conversation_id;
  if not found then raise exception 'Conversation not found' using errcode = '23503'; end if;
  if new.organization_id <> c.organization_id or new.user_id <> c.user_id then
    raise exception 'A message must belong to its conversation''s organization and user' using errcode = '23514';
  end if;
  if new.role = 'user' and new.api_messages is not null then
    raise exception 'User messages carry no API content' using errcode = '23514';
  end if;
  update public.ai_conversations set updated_at = now() where id = new.conversation_id;
  return new;
end $$;
create trigger ai_messages_before before insert on public.ai_messages
  for each row execute function public.ai_messages_before();

/** Messages are a record of what was said: never edited. */
create or replace function public.ai_messages_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'AI messages cannot be edited' using errcode = '55000';
end $$;
create trigger ai_messages_immutable before update on public.ai_messages
  for each row execute function public.ai_messages_immutable();

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;

-- Read: only your own, only while you can still use the assistant there.
create policy ai_conversations_select on public.ai_conversations for select to authenticated
  using (user_id = auth.uid() and public.has_permission(organization_id, 'ai.use'));
-- Rename and delete your own. Creating and writing messages goes through the server.
create policy ai_conversations_update on public.ai_conversations for update to authenticated
  using (user_id = auth.uid() and public.has_permission(organization_id, 'ai.use'))
  with check (user_id = auth.uid() and public.has_permission(organization_id, 'ai.use'));
create policy ai_conversations_delete on public.ai_conversations for delete to authenticated
  using (user_id = auth.uid());
create policy ai_messages_select on public.ai_messages for select to authenticated
  using (user_id = auth.uid() and public.has_permission(organization_id, 'ai.use'));

revoke insert, update on public.ai_conversations, public.ai_messages from anon, authenticated;
grant update (title) on public.ai_conversations to authenticated;
revoke execute on function public.ai_messages_before() from public, anon, authenticated;

/**
 * Usage per member for a period: message counts and tokens, never content.
 * Needs users.manage (owner) in the organization.
 */
create or replace function public.ai_usage_summary(p_org uuid, p_from timestamptz, p_to timestamptz)
returns table (user_id uuid, name text, conversations bigint, questions bigint, answers bigint, failed bigint,
               input_tokens bigint, output_tokens bigint, cache_read_tokens bigint, last_used timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission(p_org, 'users.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select m.user_id, coalesce(nullif(p.full_name, ''), p.email)::text,
         count(distinct m.conversation_id),
         count(*) filter (where m.role = 'user'),
         count(*) filter (where m.role = 'assistant' and m.status = 'complete'),
         count(*) filter (where m.role = 'assistant' and m.status <> 'complete'),
         coalesce(sum(m.input_tokens), 0)::bigint, coalesce(sum(m.output_tokens), 0)::bigint,
         coalesce(sum(m.cache_read_tokens), 0)::bigint, max(m.created_at)
  from public.ai_messages m
  left join public.profiles p on p.id = m.user_id
  where m.organization_id = p_org and m.created_at >= p_from and m.created_at < p_to
  group by m.user_id, p.full_name, p.email
  order by count(*) desc;
end $$;
revoke all on function public.ai_usage_summary(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.ai_usage_summary(uuid, timestamptz, timestamptz) to authenticated;
