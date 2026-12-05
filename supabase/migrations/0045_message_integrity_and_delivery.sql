-- 0045_message_integrity_and_delivery.sql
-- Additive Phase 3 migration (Expand/Contract compatible):
-- 1. Eliminates spurious Realtime UPDATE storms on duplicate/history message ingestion
--    (customers, conversations, and messages are untouched when an external_message_id
--    was already ingested and no placeholder metadata needs repair).
-- 2. Adds non-destructive protocol message columns (edited_at, revoked_at, reactions)
--    and monotonic delivery status progression ('pending' -> 'ambiguous' -> 'sent' ->
--    'delivered' -> 'read', plus pre-delivery 'failed').
-- 3. Extends durable outbound request tables with explicit 'unknown' (ambiguous post-send
--    timeout) state and automatic fromMe echo reconciliation.
-- 4. Aligns authorize_message_forward with 0039 connection purge guard (connection_deleting).

alter type public.message_status add value if not exists 'pending';
alter type public.message_status add value if not exists 'ambiguous';

begin;
set local lock_timeout = '10s';

-- ---------------------------------------------------------------------------
-- 1. Additive columns on public.messages
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists edited_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists reactions jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'messages_reactions_object_check'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_reactions_object_check
      check (jsonb_typeof(reactions) = 'object') not valid;
  end if;
end;
$$;

alter table public.messages
  validate constraint messages_reactions_object_check;

-- Recreate list_conversation_messages so PostgREST exposes the expanded composite row.
create or replace function public.list_conversation_messages(
  p_conversation_id uuid,
  p_limit integer default 50,
  p_before_sent_at timestamptz default null,
  p_before_id uuid default null
)
returns setof public.messages
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare
  v_org uuid;
  v_limit integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  v_org := private.current_org_id();
  if v_org is null then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and c.organization_id = v_org
  ) then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  v_limit := least(greatest(coalesce(p_limit, 50), 1), 200);

  return query
    select m.*
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.organization_id = v_org
      and (
        p_before_sent_at is null
        or m.sent_at < p_before_sent_at
        or (m.sent_at = p_before_sent_at and p_before_id is not null and m.id < p_before_id)
      )
    order by m.sent_at desc, m.id desc
    limit v_limit;
end;
$$;

revoke all on function public.list_conversation_messages(uuid, integer, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.list_conversation_messages(uuid, integer, timestamptz, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Extend durable outbound idempotency tables with explicit 'unknown' state
-- ---------------------------------------------------------------------------
alter table public.whatsapp_outbound_text_requests
  add column if not exists target_jid text,
  add column if not exists content_sha256 text,
  add column if not exists last_error_code text;

alter table public.whatsapp_outbound_text_requests
  drop constraint if exists whatsapp_outbound_text_requests_status_check,
  drop constraint if exists whatsapp_outbound_text_request_message_check;

alter table public.whatsapp_outbound_text_requests
  add constraint whatsapp_outbound_text_requests_status_check
    check (status in ('pending', 'unknown', 'sent', 'failed')) not valid,
  add constraint whatsapp_outbound_text_request_message_check
    check (
      (status in ('pending', 'unknown', 'failed') and external_message_id is null)
      or (status = 'sent' and external_message_id is not null)
    ) not valid;

alter table public.whatsapp_outbound_text_requests
  validate constraint whatsapp_outbound_text_requests_status_check,
  validate constraint whatsapp_outbound_text_request_message_check;

create index if not exists idx_whatsapp_outbound_text_reconcile
  on public.whatsapp_outbound_text_requests (connection_id, target_jid, content_sha256, created_at asc)
  where status in ('pending', 'unknown');

alter table public.whatsapp_outbound_media_requests
  add column if not exists target_jid text,
  add column if not exists last_error_code text;

alter table public.whatsapp_outbound_media_requests
  drop constraint if exists whatsapp_outbound_media_requests_status_check,
  drop constraint if exists whatsapp_outbound_media_request_message_check;

alter table public.whatsapp_outbound_media_requests
  add constraint whatsapp_outbound_media_requests_status_check
    check (status in ('pending', 'unknown', 'sent', 'failed')) not valid,
  add constraint whatsapp_outbound_media_request_message_check
    check (
      (status in ('pending', 'unknown', 'failed') and external_message_id is null and media_stored = false)
      or (status = 'sent' and external_message_id is not null)
    ) not valid;

alter table public.whatsapp_outbound_media_requests
  validate constraint whatsapp_outbound_media_requests_status_check,
  validate constraint whatsapp_outbound_media_request_message_check;

drop function if exists public.claim_whatsapp_outbound_text_request(uuid, uuid, text);
create or replace function public.claim_whatsapp_outbound_text_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_payload_sha256 text,
  p_target_jid text default null,
  p_content_sha256 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  reclaimed_count integer := 0;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_payload_sha256 is null
     or p_payload_sha256 !~ '^[0-9a-f]{64}$'
     or (p_content_sha256 is not null and p_content_sha256 !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_text_requests (
    connection_id, request_id, organization_id, payload_sha256, target_jid, content_sha256
  )
  select
    wc.id,
    p_request_id,
    wc.organization_id,
    p_payload_sha256,
    nullif(left(btrim(coalesce(p_target_jid, '')), 200), ''),
    p_content_sha256
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  -- A previously confirmed pre-transmission failure ('failed') with identical payload
  -- can be safely reclaimed by the operator using the same requestId.
  if inserted_count = 0 then
    update public.whatsapp_outbound_text_requests
    set
      status = 'pending',
      last_error_code = null,
      target_jid = coalesce(nullif(left(btrim(coalesce(p_target_jid, '')), 200), ''), target_jid),
      content_sha256 = coalesce(p_content_sha256, content_sha256),
      updated_at = now()
    where connection_id = p_connection_id
      and request_id = p_request_id
      and payload_sha256 = p_payload_sha256
      and status = 'failed';
    get diagnostics reclaimed_count = row_count;
  end if;

  select r.status, r.external_message_id, r.payload_sha256
  into current_request
  from public.whatsapp_outbound_text_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', (inserted_count = 1 or reclaimed_count = 1),
    'payloadMismatch', current_request.payload_sha256 <> p_payload_sha256,
    'status', current_request.status,
    'messageId', current_request.external_message_id
  );
end;
$$;

drop function if exists public.claim_whatsapp_outbound_media_request(uuid, uuid, text);
create or replace function public.claim_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_media_sha256 text,
  p_target_jid text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  reclaimed_count integer := 0;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_media_sha256 is null
     or p_media_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_media_requests (
    connection_id, request_id, organization_id, media_sha256, target_jid
  )
  select
    wc.id,
    p_request_id,
    wc.organization_id,
    p_media_sha256,
    nullif(left(btrim(coalesce(p_target_jid, '')), 200), '')
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  if inserted_count = 0 then
    update public.whatsapp_outbound_media_requests
    set
      status = 'pending',
      last_error_code = null,
      target_jid = coalesce(nullif(left(btrim(coalesce(p_target_jid, '')), 200), ''), target_jid),
      updated_at = now()
    where connection_id = p_connection_id
      and request_id = p_request_id
      and media_sha256 = p_media_sha256
      and status = 'failed';
    get diagnostics reclaimed_count = row_count;
  end if;

  select r.status, r.external_message_id, r.media_stored, r.media_sha256
  into current_request
  from public.whatsapp_outbound_media_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', (inserted_count = 1 or reclaimed_count = 1),
    'payloadMismatch', current_request.media_sha256 <> p_media_sha256,
    'status', current_request.status,
    'messageId', current_request.external_message_id,
    'mediaStored', current_request.media_stored
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_text_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_text_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    last_error_code = null,
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status in ('pending', 'unknown');

  if found then return true; end if;

  return exists (
    select 1
    from public.whatsapp_outbound_text_requests
    where connection_id = p_connection_id
      and request_id = p_request_id
      and status = 'sent'
      and external_message_id = p_external_message_id
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text,
  p_media_stored boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_media_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    media_stored = coalesce(p_media_stored, false),
    last_error_code = null,
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status in ('pending', 'unknown');

  if found then return true; end if;

  update public.whatsapp_outbound_media_requests
  set media_stored = coalesce(p_media_stored, false), updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'sent'
    and external_message_id = p_external_message_id;

  return found;
end;
$$;

create or replace function public.mark_whatsapp_outbound_request_unknown(
  p_connection_id uuid,
  p_request_id uuid,
  p_kind text,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_safe_error text := nullif(left(btrim(coalesce(p_error_code, '')), 80), '');
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null or p_kind not in ('text', 'media') then
    raise exception 'invalid_outbound_request' using errcode = '22023';
  end if;

  if p_kind = 'text' then
    update public.whatsapp_outbound_text_requests
    set
      status = 'unknown',
      last_error_code = coalesce(v_safe_error, 'ambiguous_transport_outcome'),
      updated_at = now()
    where connection_id = p_connection_id
      and request_id = p_request_id
      and status in ('pending', 'unknown');
    return found;
  else
    update public.whatsapp_outbound_media_requests
    set
      status = 'unknown',
      last_error_code = coalesce(v_safe_error, 'ambiguous_transport_outcome'),
      updated_at = now()
    where connection_id = p_connection_id
      and request_id = p_request_id
      and status in ('pending', 'unknown');
    return found;
  end if;
end;
$$;

revoke all on function public.claim_whatsapp_outbound_text_request(uuid, uuid, text, text, text)
  from public, anon, authenticated;
revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
revoke all on function public.mark_whatsapp_outbound_request_unknown(uuid, uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.claim_whatsapp_outbound_text_request(uuid, uuid, text, text, text)
  to service_role;
grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text, text)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
grant execute on function public.mark_whatsapp_outbound_request_unknown(uuid, uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Idempotent, zero-spurious-Realtime ingest_baileys_message_v3
-- ---------------------------------------------------------------------------
create or replace function public.ingest_baileys_message_v3(
  p_connection_id uuid,
  p_external_message_id text,
  p_direction text,
  p_message_type text,
  p_content text,
  p_customer_phone text,
  p_customer_name text,
  p_sender_name text,
  p_sent_at timestamptz,
  p_media_mime_type text default null,
  p_media_filename text default null,
  p_media_size_bytes bigint default null,
  p_source text default 'live',
  p_chat_jid text default null,
  p_chat_type text default 'direct',
  p_chat_name text default null,
  p_sender_jid text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_seller_id uuid;
  v_customer_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_chat_jid text;
  v_chat_name text := nullif(left(trim(coalesce(p_chat_name, '')), 120), '');
  v_customer_name text := nullif(left(trim(coalesce(p_customer_name, '')), 120), '');
  v_norm_content text := nullif(left(coalesce(p_content, ''), 65536), '');
  v_content_sha256 text;
  v_reason text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  v_chat_jid := nullif(left(trim(coalesce(p_chat_jid, '')), 200), '');
  if v_chat_jid is null and p_customer_phone ~ '^[+][1-9][0-9]{7,14}$' then
    v_chat_jid := ltrim(p_customer_phone, '+') || '@s.whatsapp.net';
  end if;

  v_reason := case
    when p_connection_id is null then 'invalid_connection_id'
    when p_external_message_id is null or length(trim(p_external_message_id)) not between 1 and 200 then 'invalid_external_message_id'
    when p_direction is null or p_direction not in ('inbound', 'outbound') then 'invalid_direction'
    when p_message_type is null or p_message_type not in ('text', 'image', 'audio', 'video', 'document') then 'invalid_message_type'
    when p_sent_at is null or not isfinite(p_sent_at) then 'invalid_sent_at'
    when p_source is null or p_source not in ('live', 'history') then 'invalid_source'
    when p_chat_type is null or p_chat_type not in ('direct', 'group', 'broadcast') then 'invalid_chat_type'
    when p_chat_type = 'direct' and (p_customer_phone is null or p_customer_phone !~ '^[+][1-9][0-9]{7,14}$') then 'invalid_customer_phone'
    when v_chat_jid is null or v_chat_jid = 'status@broadcast'
      or (p_chat_type = 'direct' and v_chat_jid !~ '^[1-9][0-9]{7,14}@s[.]whatsapp[.]net$')
      or (p_chat_type = 'group' and v_chat_jid !~ '^[0-9-]+@g[.]us$')
      or (p_chat_type = 'broadcast' and v_chat_jid !~ '^[0-9-]+@broadcast$') then 'invalid_chat_jid'
    else null end;
  if v_reason is not null then
    raise exception 'invalid_message' using errcode = '22023', detail = json_build_object('reason', v_reason)::text;
  end if;

  select wc.organization_id, wc.seller_id
    into v_org_id, v_seller_id
  from public.whatsapp_connections wc
  join public.sellers s on s.id = wc.seller_id and s.organization_id = wc.organization_id
  where wc.id = p_connection_id;

  if v_org_id is null or v_seller_id is null then
    raise exception 'connection_not_found_or_invalid' using errcode = '23503';
  end if;

  -- Preserve 0041 organization deletion write guard even on fast deduplication path.
  if exists (
    select 1
    from public.organizations o
    where o.id = v_org_id
      and o.deletion_requested_at is not null
      and not exists (
        select 1
        from private.organization_deletion_authorizations a
        where a.organization_id = v_org_id
          and a.txid = txid_current()
      )
  ) then
    raise exception 'organization_deleting' using errcode = '55000';
  end if;

  -- Fast idempotent check: if conversation + message already exist, avoid touching
  -- messages/customers/conversations unless a placeholder customer name or newer
  -- last_message_at actually needs advancing. Eliminates Realtime storms on replay.
  select c.id, c.customer_id
    into v_conversation_id, v_customer_id
  from public.conversations c
  where c.organization_id = v_org_id
    and c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = v_chat_jid;

  if v_conversation_id is not null then
    select m.id
      into v_message_id
    from public.messages m
    where m.conversation_id = v_conversation_id
      and m.external_message_id = p_external_message_id;

    if v_message_id is not null then
      if p_chat_type = 'direct'
         and v_customer_id is not null
         and v_customer_name is not null
         and v_customer_name <> p_customer_phone then
        update public.customers
        set name = v_customer_name
        where id = v_customer_id
          and organization_id = v_org_id
          and name = phone_number;
      end if;

      update public.conversations
      set last_message_at = p_sent_at,
          updated_at = now()
      where id = v_conversation_id
        and organization_id = v_org_id
        and (last_message_at is null or p_sent_at > last_message_at);

      return jsonb_build_object(
        'message_id', v_message_id,
        'conversation_id', v_conversation_id,
        'deduplicated', true
      );
    end if;
  end if;

  if p_chat_type = 'direct' then
    select cu.id
      into v_customer_id
    from public.customers cu
    where cu.organization_id = v_org_id
      and cu.phone_number = p_customer_phone;

    if v_customer_id is null then
      insert into public.customers as existing_customer (organization_id, name, phone_number)
      values (
        v_org_id,
        coalesce(v_customer_name, p_customer_phone),
        p_customer_phone
      )
      on conflict (organization_id, phone_number)
      do update set name = excluded.name
      where existing_customer.name = existing_customer.phone_number
        and excluded.name <> excluded.phone_number
      returning id into v_customer_id;

      if v_customer_id is null then
        select cu.id
          into v_customer_id
        from public.customers cu
        where cu.organization_id = v_org_id
          and cu.phone_number = p_customer_phone;
      end if;
    elsif v_customer_name is not null and v_customer_name <> p_customer_phone then
      update public.customers
      set name = v_customer_name
      where id = v_customer_id
        and organization_id = v_org_id
        and name = phone_number;
    end if;
  end if;

  if v_conversation_id is null then
    insert into public.conversations as existing_conv (
      organization_id, customer_id, seller_id, whatsapp_connection_id,
      chat_jid, chat_type, chat_name
    )
    values (
      v_org_id,
      v_customer_id,
      v_seller_id,
      p_connection_id,
      v_chat_jid,
      p_chat_type,
      case when p_chat_type = 'direct' then null else coalesce(v_chat_name, v_customer_name) end
    )
    on conflict (organization_id, whatsapp_connection_id, chat_jid)
    do update set
      customer_id = coalesce(excluded.customer_id, existing_conv.customer_id),
      chat_name = case
        when p_chat_type = 'direct' then null
        else coalesce(excluded.chat_name, existing_conv.chat_name)
      end,
      updated_at = now()
    where existing_conv.customer_id is distinct from coalesce(excluded.customer_id, existing_conv.customer_id)
       or existing_conv.chat_name is distinct from (
         case when p_chat_type = 'direct' then null else coalesce(excluded.chat_name, existing_conv.chat_name) end
       )
    returning id into v_conversation_id;

    if v_conversation_id is null then
      select c.id
        into v_conversation_id
      from public.conversations c
      where c.organization_id = v_org_id
        and c.whatsapp_connection_id = p_connection_id
        and c.chat_jid = v_chat_jid;
    end if;
  elsif p_chat_type <> 'direct' and coalesce(v_chat_name, v_customer_name) is not null then
    update public.conversations
    set chat_name = coalesce(v_chat_name, v_customer_name),
        updated_at = now()
    where id = v_conversation_id
      and organization_id = v_org_id
      and chat_name is null;
  end if;

  insert into public.messages (
    organization_id, conversation_id, origin_connection_id, external_message_id, direction,
    message_type, content, media_mime_type, media_filename, media_size_bytes,
    status, sender_name, sender_jid, sent_at, source
  )
  values (
    v_org_id,
    v_conversation_id,
    p_connection_id,
    p_external_message_id,
    p_direction::public.message_direction,
    p_message_type::public.message_type,
    v_norm_content,
    nullif(left(coalesce(p_media_mime_type, ''), 160), ''),
    nullif(left(coalesce(p_media_filename, ''), 255), ''),
    case when p_media_size_bytes between 0 and 104857600 then p_media_size_bytes else null end,
    case when p_direction = 'outbound' then 'sent'::public.message_status else null end,
    nullif(left(coalesce(p_sender_name, ''), 120), ''),
    nullif(left(coalesce(p_sender_jid, ''), 200), ''),
    p_sent_at,
    p_source
  )
  on conflict (conversation_id, external_message_id) do nothing
  returning id into v_message_id;

  if v_message_id is null then
    select m.id
      into v_message_id
    from public.messages m
    where m.conversation_id = v_conversation_id
      and m.external_message_id = p_external_message_id;

    update public.conversations
    set last_message_at = p_sent_at,
        updated_at = now()
    where id = v_conversation_id
      and organization_id = v_org_id
      and (last_message_at is null or p_sent_at > last_message_at);

    return jsonb_build_object(
      'message_id', v_message_id,
      'conversation_id', v_conversation_id,
      'deduplicated', true
    );
  end if;

  -- Reconcile any ambiguous ('unknown' / 'pending') outbound text request when its
  -- authoritative WhatsApp fromMe echo arrives within 15 minutes.
  if p_direction = 'outbound' and p_message_type = 'text' and v_norm_content is not null then
    v_content_sha256 := encode(
      pg_catalog.sha256(pg_catalog.convert_to(btrim(v_norm_content), 'UTF8')),
      'hex'
    );
    update public.whatsapp_outbound_text_requests r
    set
      status = 'sent',
      external_message_id = p_external_message_id,
      last_error_code = null,
      updated_at = now()
    where r.ctid = (
      select candidate.ctid
      from public.whatsapp_outbound_text_requests candidate
      where candidate.connection_id = p_connection_id
        and candidate.target_jid = v_chat_jid
        and candidate.content_sha256 = v_content_sha256
        and candidate.status in ('pending', 'unknown')
        and candidate.created_at >= now() - interval '15 minutes'
      order by candidate.created_at asc
      limit 1
      for update skip locked
    );
  end if;

  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
      unread_count = unread_count + case
        when p_source = 'live' and p_direction = 'inbound' then 1 else 0
      end,
      updated_at = now()
  where id = v_conversation_id
    and organization_id = v_org_id;

  return jsonb_build_object(
    'message_id', v_message_id,
    'conversation_id', v_conversation_id,
    'deduplicated', false
  );
end;
$$;

revoke all on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint, text, text, text, text, text
) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Monotonic outbound delivery status progression RPC
-- ---------------------------------------------------------------------------
create or replace function public.update_baileys_message_status(
  p_connection_id uuid,
  p_external_message_id text,
  p_status text,
  p_chat_jid text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_rank integer;
  v_chat_jid text := nullif(btrim(coalesce(p_chat_jid, '')), '');
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_external_message_id is null
     or length(btrim(p_external_message_id)) not between 1 and 200
     or p_status is null
     or p_status not in ('pending', 'ambiguous', 'sent', 'delivered', 'read', 'failed') then
    raise exception 'invalid_message_status_update' using errcode = '22023';
  end if;

  v_new_rank := case p_status
    when 'pending' then 1
    when 'ambiguous' then 2
    when 'sent' then 3
    when 'delivered' then 4
    when 'read' then 5
    else 0
  end;

  update public.messages m
  set status = p_status::public.message_status
  from public.conversations c
  where m.conversation_id = c.id
    and m.organization_id = c.organization_id
    and c.whatsapp_connection_id = p_connection_id
    and (v_chat_jid is null or c.chat_jid = v_chat_jid)
    and m.external_message_id = p_external_message_id
    and m.direction = 'outbound'
    and m.status::text is distinct from p_status
    and (
      (p_status = 'failed' and coalesce(m.status::text, 'pending') in ('pending', 'ambiguous'))
      or (
        p_status <> 'failed'
        and v_new_rank > (
          case m.status::text
            when 'pending' then 1
            when 'ambiguous' then 2
            when 'sent' then 3
            when 'delivered' then 4
            when 'read' then 5
            else 0
          end
        )
      )
    );

  return found;
end;
$$;

revoke all on function public.update_baileys_message_status(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.update_baileys_message_status(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Non-destructive protocol message mutation RPC (edit, revoke, reaction)
-- ---------------------------------------------------------------------------
create or replace function public.apply_baileys_message_mutation(
  p_connection_id uuid,
  p_chat_jid text,
  p_target_external_message_id text,
  p_mutation_type text,
  p_content text default null,
  p_actor_key text default null,
  p_emoji text default null,
  p_occurred_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chat_jid text := nullif(btrim(coalesce(p_chat_jid, '')), '');
  v_target_id text := nullif(btrim(coalesce(p_target_external_message_id, '')), '');
  v_actor text := nullif(left(btrim(coalesce(p_actor_key, '')), 200), '');
  v_emoji text := left(btrim(coalesce(p_emoji, '')), 32);
  v_content text := nullif(left(coalesce(p_content, ''), 65536), '');
  v_ts timestamptz := coalesce(p_occurred_at, now());
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or v_chat_jid is null
     or v_target_id is null
     or p_mutation_type is null
     or p_mutation_type not in ('edit', 'revoke', 'reaction') then
    raise exception 'invalid_message_mutation' using errcode = '22023';
  end if;

  if p_mutation_type = 'revoke' then
    update public.messages m
    set revoked_at = coalesce(m.revoked_at, v_ts)
    from public.conversations c
    where m.conversation_id = c.id
      and m.organization_id = c.organization_id
      and c.whatsapp_connection_id = p_connection_id
      and c.chat_jid = v_chat_jid
      and m.external_message_id = v_target_id
      and m.revoked_at is null;
    return found;
  elsif p_mutation_type = 'edit' then
    if v_content is null then
      raise exception 'invalid_message_mutation' using errcode = '22023';
    end if;
    update public.messages m
    set
      content = v_content,
      edited_at = greatest(coalesce(m.edited_at, v_ts), v_ts)
    from public.conversations c
    where m.conversation_id = c.id
      and m.organization_id = c.organization_id
      and c.whatsapp_connection_id = p_connection_id
      and c.chat_jid = v_chat_jid
      and m.external_message_id = v_target_id
      and m.revoked_at is null
      and (m.content is distinct from v_content or m.edited_at is null);
    return found;
  else
    if v_actor is null then
      raise exception 'invalid_message_mutation' using errcode = '22023';
    end if;
    update public.messages m
    set reactions = case
      when v_emoji = '' then coalesce(m.reactions, '{}'::jsonb) - v_actor
      when (select count(*) from jsonb_object_keys(coalesce(m.reactions, '{}'::jsonb))) >= 50
           and not (coalesce(m.reactions, '{}'::jsonb) ? v_actor)
        then coalesce(m.reactions, '{}'::jsonb)
      else jsonb_set(coalesce(m.reactions, '{}'::jsonb), array[v_actor], to_jsonb(v_emoji), true)
    end
    from public.conversations c
    where m.conversation_id = c.id
      and m.organization_id = c.organization_id
      and c.whatsapp_connection_id = p_connection_id
      and c.chat_jid = v_chat_jid
      and m.external_message_id = v_target_id
      and (
        (v_emoji = '' and (coalesce(m.reactions, '{}'::jsonb) ? v_actor))
        or (v_emoji <> '' and coalesce(m.reactions ->> v_actor, '') <> v_emoji)
      );
    return found;
  end if;
end;
$$;

revoke all on function public.apply_baileys_message_mutation(
  uuid, text, text, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.apply_baileys_message_mutation(
  uuid, text, text, text, text, text, text, timestamptz
) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Harden authorize_message_forward against connections pending purge (0039)
-- ---------------------------------------------------------------------------
create or replace function public.authorize_message_forward(
  p_source_conversation_id uuid,
  p_source_message_id uuid,
  p_target_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_profile_role text;
  v_source_connection_id uuid;
  v_source_deleting timestamptz;
  v_target_connection_id uuid;
  v_target_deleting timestamptz;
  v_target_connection_status public.whatsapp_connection_status;
  v_target_chat_type text;
  v_target_customer_id uuid;
  v_target_phone text;
  v_source_msg record;
begin
  if auth.uid() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select p.organization_id, p.role
    into v_org_id, v_profile_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null or v_org_id <> private.current_org_id() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_profile_role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_source_conversation_id is null
     or p_source_message_id is null
     or p_target_conversation_id is null then
    raise exception 'invalid_forward_request' using errcode = '22023';
  end if;

  if p_source_conversation_id = p_target_conversation_id then
    raise exception 'same_conversation_forward' using errcode = '22023';
  end if;

  select c.whatsapp_connection_id
    into v_source_connection_id
  from public.conversations c
  where c.id = p_source_conversation_id
    and c.organization_id = v_org_id;

  if v_source_connection_id is null then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  select wc.deletion_requested_at
    into v_source_deleting
  from public.whatsapp_connections wc
  where wc.id = v_source_connection_id
    and wc.organization_id = v_org_id;

  if not found then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  if v_source_deleting is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;

  select
    m.id,
    m.message_type::text as message_type,
    m.content,
    m.media_storage_path,
    m.media_mime_type,
    m.media_filename,
    m.media_size_bytes,
    m.media_download_status,
    m.media_is_gif,
    m.revoked_at
  into v_source_msg
  from public.messages m
  where m.id = p_source_message_id
    and m.conversation_id = p_source_conversation_id
    and m.organization_id = v_org_id;

  if not found or v_source_msg.revoked_at is not null then
    raise exception 'source_message_not_found' using errcode = '22023';
  end if;

  if v_source_msg.message_type = 'text' then
    if nullif(btrim(coalesce(v_source_msg.content, '')), '') is null then
      raise exception 'empty_forward_message' using errcode = '22023';
    end if;
  elsif v_source_msg.message_type in ('image', 'audio', 'video', 'document') then
    if v_source_msg.media_download_status is distinct from 'ready'
       or v_source_msg.media_storage_path is null
       or v_source_msg.media_storage_path !~ ('^' || v_source_connection_id::text || '/') then
      raise exception 'source_media_unavailable' using errcode = '22023';
    end if;
  else
    raise exception 'unsupported_forward_type' using errcode = '22023';
  end if;

  select c.whatsapp_connection_id, c.chat_type, c.customer_id
    into v_target_connection_id, v_target_chat_type, v_target_customer_id
  from public.conversations c
  where c.id = p_target_conversation_id
    and c.organization_id = v_org_id;

  if v_target_connection_id is null then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  if v_target_chat_type is distinct from 'direct' then
    raise exception 'target_chat_unsupported' using errcode = '22023';
  end if;

  select wc.connection_status, wc.deletion_requested_at
    into v_target_connection_status, v_target_deleting
  from public.whatsapp_connections wc
  where wc.id = v_target_connection_id
    and wc.organization_id = v_org_id;

  if not found then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  if v_target_deleting is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;

  if v_target_connection_status is distinct from 'connected' then
    raise exception 'target_connection_inactive' using errcode = '22023';
  end if;

  select cu.phone_number
    into v_target_phone
  from public.customers cu
  where cu.id = v_target_customer_id
    and cu.organization_id = v_org_id
    and cu.phone_number ~ '^\+[1-9][0-9]{7,14}$';

  if v_target_phone is null then
    raise exception 'customer_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'target_connection_id', v_target_connection_id,
    'target_phone', v_target_phone,
    'source_message_id', v_source_msg.id,
    'message_type', v_source_msg.message_type,
    'content', v_source_msg.content,
    'media_storage_path', v_source_msg.media_storage_path,
    'media_mime_type', v_source_msg.media_mime_type,
    'media_filename', v_source_msg.media_filename,
    'media_size_bytes', v_source_msg.media_size_bytes,
    'media_is_gif', coalesce(v_source_msg.media_is_gif, false)
  );
end;
$$;

revoke all on function public.authorize_message_forward(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.authorize_message_forward(uuid, uuid, uuid)
  to authenticated;

commit;

notify pgrst, 'reload schema';
