-- 0035 (renumbered from 0032): Reliability layer for outbound sends and inbound ingestion.
--
-- message_outbox implements the transactional outbox pattern for panel
-- sends: the dispatch intent is persisted BEFORE socket.sendMessage() is
-- invoked, and every post-dispatch step is a state transition that a
-- background reconciler can safely retry. The state machine is:
--
--   pending         -> sent | failed | ambiguous   (registered, not dispatched)
--   sent            -> persist_pending | completed (WhatsApp confirmed dispatch)
--   persist_pending -> completed                   (sent, but DB write failed;
--                                                   retried idempotently only)
--   ambiguous       -> sent | completed | failed   (dispatch outcome unknown;
--                                                   NEVER returns to pending,
--                                                   so the message can not be
--                                                   re-sent automatically)
--   completed       -> (terminal)
--   failed          -> (terminal here; only register_message_outbox may
--                      reactivate a FAILED row, because failed means the
--                      message never reached WhatsApp and re-sending is safe)
--
-- ingestion_queue is the durable mirror of messages that failed their first
-- persistence attempt. It is strictly idempotent per
-- (session_id, remote_jid, external_message_id): a COMPLETED row is never
-- re-queued and a duplicate staging call never creates a second row. The
-- service additionally keeps a local write-ahead log so retries survive
-- Supabase outages and process restarts.
--
-- Both tables are machine-owned: RLS is enabled with no policies (deny by
-- default for anon/authenticated) and every function is service_role-only.

begin;

-- ---------------------------------------------------------------------
-- Outbox state machine helper (private, immutable)
-- ---------------------------------------------------------------------
create or replace function private.outbox_transition_allowed(
  p_from text,
  p_to text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'pending' then p_to in ('sent', 'failed', 'ambiguous')
    when 'sent' then p_to in ('persist_pending', 'completed')
    when 'persist_pending' then p_to in ('completed')
    when 'ambiguous' then p_to in ('sent', 'completed', 'failed')
    else false -- completed/failed are terminal for automatic transitions
  end;
$$;

revoke all on function private.outbox_transition_allowed(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- public.message_outbox
-- ---------------------------------------------------------------------
create table if not exists public.message_outbox (
  id                   uuid primary key default gen_random_uuid(),
  -- Client-generated key (one per operator send action). Two HTTP retries
  -- or two service restarts carrying the same key never dispatch twice.
  idempotency_key      text not null,
  -- Baileys session identifier: the whatsapp_connections row that owns
  -- the socket which dispatches the message.
  session_id           uuid not null references public.whatsapp_connections (id) on delete cascade,
  remote_jid           text not null,
  -- Full dispatch context: requestedAt, phone, text and the normalized
  -- event used to persist the message once WhatsApp confirms it.
  payload              jsonb not null,
  -- Message id returned by Baileys (null until dispatch is confirmed).
  external_message_id  text,
  status               text not null default 'pending',
  attempts             integer not null default 0,
  last_error           text,
  -- Worker scheduling: rows become claimable when next_attempt_at <= now().
  next_attempt_at      timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint message_outbox_idempotency_key_key unique (idempotency_key),
  constraint message_outbox_status_check check (
    status in ('pending', 'sent', 'persist_pending', 'completed', 'failed', 'ambiguous')
  ),
  constraint message_outbox_attempts_check check (attempts between 0 and 100000),
  constraint message_outbox_remote_jid_check check (
    remote_jid ~ '^([1-9][0-9]{7,14}@s[.]whatsapp[.]net|[0-9-]+@g[.]us|[0-9-]+@broadcast)$'
  ),
  constraint message_outbox_payload_check check (jsonb_typeof(payload) = 'object'),
  constraint message_outbox_last_error_check check (last_error is null or char_length(last_error) <= 500)
);

comment on table public.message_outbox is
  'Transactional outbox for WhatsApp panel sends. Dispatch is registered here BEFORE socket.sendMessage(); the reconciler worker retries persistence and resolves ambiguous outcomes without ever re-sending automatically.';

create index if not exists idx_message_outbox_sweep
  on public.message_outbox (next_attempt_at)
  where status in ('pending', 'sent', 'persist_pending', 'ambiguous');
create index if not exists idx_message_outbox_session
  on public.message_outbox (session_id, status);

alter table public.message_outbox enable row level security;

revoke all on public.message_outbox from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- public.ingestion_queue (durable staging / dead letter)
-- ---------------------------------------------------------------------
create table if not exists public.ingestion_queue (
  id                   uuid primary key default gen_random_uuid(),
  session_id           uuid not null references public.whatsapp_connections (id) on delete cascade,
  remote_jid           text not null,
  external_message_id  text not null,
  source               text not null default 'live',
  -- Normalized event payload (same shape accepted by ingest_baileys_message_v3).
  payload              jsonb not null,
  status               text not null default 'pending',
  attempts             integer not null default 0,
  last_error           text,
  discard_reason       text,
  next_attempt_at      timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- Strict idempotency: one row per event identity, ever.
  constraint ingestion_queue_event_key unique (session_id, remote_jid, external_message_id),
  constraint ingestion_queue_status_check check (status in ('pending', 'completed', 'discarded')),
  constraint ingestion_queue_source_check check (source in ('live', 'history')),
  constraint ingestion_queue_attempts_check check (attempts between 0 and 100000),
  constraint ingestion_queue_payload_check check (jsonb_typeof(payload) = 'object'),
  constraint ingestion_queue_last_error_check check (last_error is null or char_length(last_error) <= 500),
  constraint ingestion_queue_discard_reason_check check (discard_reason is null or char_length(discard_reason) <= 200)
);

comment on table public.ingestion_queue is
  'Durable mirror of inbound/history events whose first persistence attempt failed. Strictly idempotent per (session_id, remote_jid, external_message_id); completed rows are never re-queued.';

create index if not exists idx_ingestion_queue_pending
  on public.ingestion_queue (next_attempt_at)
  where status = 'pending';

alter table public.ingestion_queue enable row level security;

revoke all on public.ingestion_queue from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- register_message_outbox
-- ---------------------------------------------------------------------
-- Registers the dispatch intent before socket.sendMessage(). Idempotent by
-- idempotency_key:
--   * unknown key            -> inserts a 'pending' row (reactivated = false)
--   * existing 'failed' row  -> reactivates it to 'pending' (safe: the
--                               previous attempt never reached WhatsApp)
--   * any other status       -> returns the current state WITHOUT inserting;
--                               the caller must NOT dispatch again.
create or replace function public.register_message_outbox(
  p_idempotency_key text,
  p_session_id uuid,
  p_remote_jid text,
  p_payload jsonb,
  p_stale_after_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $register$
declare
  v_existing public.message_outbox%rowtype;
  v_id uuid;
  v_status text;
  v_external text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_idempotency_key is null
     or char_length(btrim(p_idempotency_key)) not between 1 and 200
     or p_session_id is null
     or p_remote_jid is null
     or p_remote_jid !~ '^([1-9][0-9]{7,14}@s[.]whatsapp[.]net|[0-9-]+@g[.]us|[0-9-]+@broadcast)$'
     or jsonb_typeof(p_payload) is distinct from 'object'
     or p_payload = '{}'::jsonb
     or p_stale_after_seconds is null
     or p_stale_after_seconds not between 30 and 86400 then
    raise exception 'invalid_outbox_registration' using errcode = '22023';
  end if;

  if not exists (select 1 from public.whatsapp_connections where id = p_session_id) then
    raise exception 'connection_not_found_or_invalid' using errcode = '23503';
  end if;

  select * into v_existing
  from public.message_outbox
  where idempotency_key = p_idempotency_key
  for update;

  if not found then
    insert into public.message_outbox (
      idempotency_key, session_id, remote_jid, payload, status, next_attempt_at
    )
    values (
      btrim(p_idempotency_key), p_session_id, p_remote_jid, p_payload, 'pending',
      now() + make_interval(secs => p_stale_after_seconds)
    )
    returning id, status, external_message_id into v_id, v_status, v_external;

    return jsonb_build_object(
      'outbox_id', v_id,
      'status', v_status,
      'external_message_id', v_external,
      'reactivated', false
    );
  end if;

  if v_existing.status = 'failed' then
    -- Reactivation of a definitively failed dispatch: the message never
    -- reached WhatsApp, so re-sending under the same key is safe.
    update public.message_outbox
    set status = 'pending',
        attempts = 0,
        last_error = null,
        external_message_id = null,
        payload = p_payload,
        remote_jid = p_remote_jid,
        session_id = p_session_id,
        next_attempt_at = now() + make_interval(secs => p_stale_after_seconds),
        updated_at = now()
    where id = v_existing.id
    returning id, status, external_message_id into v_id, v_status, v_external;

    return jsonb_build_object(
      'outbox_id', v_id,
      'status', v_status,
      'external_message_id', v_external,
      'reactivated', true
    );
  end if;

  -- pending / sent / persist_pending / completed / ambiguous: the request is
  -- already owned by a previous (or concurrent) dispatch. Never re-send.
  return jsonb_build_object(
    'outbox_id', v_existing.id,
    'status', v_existing.status,
    'external_message_id', v_existing.external_message_id,
    'reactivated', false
  );
end;
$register$;

revoke all on function public.register_message_outbox(text, uuid, text, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public.register_message_outbox(text, uuid, text, jsonb, integer)
  to service_role;

-- ---------------------------------------------------------------------
-- advance_message_outbox
-- ---------------------------------------------------------------------
-- Compare-and-set transition guarded by private.outbox_transition_allowed.
-- p_expected_statuses implements optimistic concurrency: the update only
-- applies when the current status is one of the expected ones, so a stale
-- worker can never overwrite a newer state. Invalid transitions raise
-- 'invalid_outbox_transition' (ambiguous -> pending is impossible by
-- construction, which is what forbids automatic re-sends).
--
-- The 6-argument revision (without p_payload) is dropped first: changing the
-- parameter list would otherwise leave an ambiguous overload behind.
drop function if exists public.advance_message_outbox(uuid, text[], text, text, text, integer);

create or replace function public.advance_message_outbox(
  p_outbox_id uuid,
  p_expected_statuses text[],
  p_status text,
  p_external_message_id text default null,
  p_last_error text default null,
  p_next_attempt_after_seconds integer default null,
  p_payload jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $advance$
declare
  v_current text;
  v_status text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_outbox_id is null
     or p_status is null
     or p_status not in ('pending', 'sent', 'persist_pending', 'completed', 'failed', 'ambiguous')
     or p_expected_statuses is null
     or array_length(p_expected_statuses, 1) is null
     or p_expected_statuses <@ array['pending', 'sent', 'persist_pending', 'completed', 'failed', 'ambiguous']::text[] = false
     or (p_external_message_id is not null and char_length(p_external_message_id) not between 1 and 200)
     or (p_next_attempt_after_seconds is not null and p_next_attempt_after_seconds not between 5 and 86400)
     or (p_payload is not null and jsonb_typeof(p_payload) is distinct from 'object') then
    raise exception 'invalid_outbox_transition' using errcode = '22023';
  end if;

  select status into v_current
  from public.message_outbox
  where id = p_outbox_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'status', null);
  end if;

  if not (v_current = any (p_expected_statuses)) then
    return jsonb_build_object('ok', false, 'status', v_current);
  end if;

  if not private.outbox_transition_allowed(v_current, p_status) then
    raise exception 'invalid_outbox_transition' using errcode = '22023';
  end if;

  update public.message_outbox
  set status = p_status,
      external_message_id = coalesce(p_external_message_id, external_message_id),
      last_error = case
        when p_last_error is null then null
        else left(p_last_error, 500)
      end,
      next_attempt_at = case
        when p_next_attempt_after_seconds is null then now()
        else now() + make_interval(secs => p_next_attempt_after_seconds)
      end,
      -- Shallow merge: o evento normalizado enriquece o payload registrado
      -- antes do disparo (requestedAt/phone/text) sem descartá-lo.
      payload = case
        when p_payload is null then message_outbox.payload
        else message_outbox.payload || p_payload
      end,
      updated_at = now()
  where id = p_outbox_id;

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$advance$;

revoke all on function public.advance_message_outbox(uuid, text[], text, text, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.advance_message_outbox(uuid, text[], text, text, text, integer, jsonb)
  to service_role;

-- ---------------------------------------------------------------------
-- claim_message_outbox
-- ---------------------------------------------------------------------
-- Atomic lease for the reconciler worker: selects due rows in the given
-- statuses (SKIP LOCKED so overlapping workers never collide), increments
-- attempts and pushes next_attempt_at forward by the lease window.
create or replace function public.claim_message_outbox(
  p_statuses text[],
  p_limit integer default 25,
  p_lease_seconds integer default 60
)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $claim$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_statuses is null
     or array_length(p_statuses, 1) is null
     or p_statuses <@ array['pending', 'sent', 'persist_pending', 'completed', 'failed', 'ambiguous']::text[] = false
     or p_limit is null or p_limit not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 5 and 3600 then
    raise exception 'invalid_outbox_claim' using errcode = '22023';
  end if;

  return query
  with candidates as (
    select id
    from public.message_outbox
    where status = any (p_statuses)
      and next_attempt_at <= now()
    order by next_attempt_at, created_at
    limit p_limit
    for update skip locked
  )
  update public.message_outbox m
  set attempts = m.attempts + 1,
      next_attempt_at = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  from candidates
  where m.id = candidates.id
  returning jsonb_build_object(
    'id', m.id,
    'session_id', m.session_id,
    'remote_jid', m.remote_jid,
    'payload', m.payload,
    'status', m.status,
    'attempts', m.attempts,
    'external_message_id', m.external_message_id,
    'created_at', m.created_at,
    'updated_at', m.updated_at
  );
end;
$claim$;

revoke all on function public.claim_message_outbox(text[], integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_message_outbox(text[], integer, integer)
  to service_role;

-- ---------------------------------------------------------------------
-- find_outbound_send_echo
-- ---------------------------------------------------------------------
-- Evidence used to resolve 'ambiguous' rows WITHOUT re-sending: WhatsApp
-- echoes every sent message back to the originating account, and that echo
-- is persisted through the normal messages.upsert path. If an outbound
-- message for the same chat exists inside the dispatch window (and carries
-- the same text content when provided), the send reached WhatsApp.
create or replace function public.find_outbound_send_echo(
  p_session_id uuid,
  p_remote_jid text,
  p_window_start timestamptz,
  p_window_end timestamptz,
  p_content text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $echo$
declare
  v_found boolean;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_session_id is null
     or p_remote_jid is null
     or p_window_start is null
     or p_window_end is null
     or p_window_end < p_window_start then
    raise exception 'invalid_echo_lookup' using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where c.whatsapp_connection_id = p_session_id
      and c.chat_jid = p_remote_jid
      and m.direction = 'outbound'
      and m.sent_at between p_window_start and p_window_end
      and (p_content is null or m.content = left(p_content, 65536))
  ) into v_found;

  return v_found;
end;
$echo$;

revoke all on function public.find_outbound_send_echo(uuid, text, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.find_outbound_send_echo(uuid, text, timestamptz, timestamptz, text)
  to service_role;

-- ---------------------------------------------------------------------
-- stage_baileys_ingestion_retry
-- ---------------------------------------------------------------------
-- Durable staging of an event whose first persistence attempt failed.
-- Strict idempotency per (session_id, remote_jid, external_message_id):
--   * unknown key              -> inserts a 'pending' row
--   * existing 'pending' row   -> refreshes payload/backoff (no duplicate)
--   * 'completed' row          -> never re-queued (returns completed)
--   * 'discarded' row          -> never re-queued (terminal, returns discarded)
create or replace function public.stage_baileys_ingestion_retry(
  p_session_id uuid,
  p_remote_jid text,
  p_external_message_id text,
  p_source text,
  p_payload jsonb,
  p_last_error text default null,
  p_retry_after_seconds integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $stage$
declare
  v_existing public.ingestion_queue%rowtype;
  v_status text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_session_id is null
     or p_remote_jid is null
     or p_external_message_id is null
     or char_length(p_external_message_id) not between 1 and 200
     or p_source is null or p_source not in ('live', 'history')
     or jsonb_typeof(p_payload) is distinct from 'object'
     or p_retry_after_seconds is null or p_retry_after_seconds not between 5 and 86400
     or (p_last_error is not null and char_length(p_last_error) > 500) then
    raise exception 'invalid_ingestion_staging' using errcode = '22023';
  end if;

  select * into v_existing
  from public.ingestion_queue
  where session_id = p_session_id
    and remote_jid = p_remote_jid
    and external_message_id = p_external_message_id
  for update;

  if not found then
    insert into public.ingestion_queue (
      session_id, remote_jid, external_message_id, source, payload, status, next_attempt_at
    )
    values (
      p_session_id, p_remote_jid, p_external_message_id, p_source, p_payload, 'pending',
      now() + make_interval(secs => p_retry_after_seconds)
    );
    return jsonb_build_object('status', 'pending', 'queued', true);
  end if;

  if v_existing.status in ('completed', 'discarded') then
    return jsonb_build_object('status', v_existing.status, 'queued', false);
  end if;

  update public.ingestion_queue
  set payload = p_payload,
      source = p_source,
      last_error = case when p_last_error is null then null else left(p_last_error, 500) end,
      next_attempt_at = now() + make_interval(secs => p_retry_after_seconds),
      updated_at = now()
  where id = v_existing.id;

  return jsonb_build_object('status', 'pending', 'queued', true);
end;
$stage$;

revoke all on function public.stage_baileys_ingestion_retry(uuid, text, text, text, jsonb, text, integer)
  from public, anon, authenticated;
grant execute on function public.stage_baileys_ingestion_retry(uuid, text, text, text, jsonb, text, integer)
  to service_role;

-- ---------------------------------------------------------------------
-- finalize_baileys_ingestion_retry
-- ---------------------------------------------------------------------
-- Terminal transition for a staged event: 'completed' after a successful
-- retry, or 'discarded' with an explicit reason once retries are exhausted.
create or replace function public.finalize_baileys_ingestion_retry(
  p_session_id uuid,
  p_remote_jid text,
  p_external_message_id text,
  p_status text,
  p_discard_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $finalize$
declare
  v_status text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_session_id is null
     or p_remote_jid is null
     or p_external_message_id is null
     or p_status is null or p_status not in ('completed', 'discarded')
     or (p_discard_reason is not null and char_length(p_discard_reason) > 200) then
    raise exception 'invalid_ingestion_finalization' using errcode = '22023';
  end if;

  update public.ingestion_queue
  set status = p_status,
      discard_reason = case when p_status = 'discarded' then p_discard_reason else null end,
      updated_at = now()
  where session_id = p_session_id
    and remote_jid = p_remote_jid
    and external_message_id = p_external_message_id
    and status = 'pending';

  if not found then
    select status into v_status
    from public.ingestion_queue
    where session_id = p_session_id
      and remote_jid = p_remote_jid
      and external_message_id = p_external_message_id;
    return jsonb_build_object('ok', false, 'status', v_status);
  end if;

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$finalize$;

revoke all on function public.finalize_baileys_ingestion_retry(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.finalize_baileys_ingestion_retry(uuid, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------
-- list_pending_baileys_ingestion_retries
-- ---------------------------------------------------------------------
-- Rehydration source for the service after a restart: pending staged rows
-- (due for a retry) are replayed into the local WAL, which deduplicates by
-- event identity. The ingest RPC remains idempotent, so replay is safe.
create or replace function public.list_pending_baileys_ingestion_retries(
  p_limit integer default 500
)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $list$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'invalid_ingestion_listing' using errcode = '22023';
  end if;

  return query
  select jsonb_build_object(
    'session_id', q.session_id,
    'remote_jid', q.remote_jid,
    'external_message_id', q.external_message_id,
    'source', q.source,
    'payload', q.payload,
    'attempts', q.attempts,
    'last_error', q.last_error
  )
  from public.ingestion_queue q
  where q.status = 'pending'
    and q.next_attempt_at <= now()
  order by q.next_attempt_at
  limit p_limit;
end;
$list$;

revoke all on function public.list_pending_baileys_ingestion_retries(integer)
  from public, anon, authenticated;
grant execute on function public.list_pending_baileys_ingestion_retries(integer)
  to service_role;

notify pgrst, 'reload schema';

commit;