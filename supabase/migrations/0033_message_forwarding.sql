-- 0033_message_forwarding.sql
-- Tenant-scoped authorization, forwarding metadata, and durable outbound text
-- idempotency for forwarding messages between conversations (#61).

begin;

alter table public.messages
  add column if not exists is_forwarded boolean not null default false,
  add column if not exists forwarded_from_message_id uuid references public.messages(id) on delete set null;

create index if not exists idx_messages_forwarded_from
  on public.messages (forwarded_from_message_id)
  where forwarded_from_message_id is not null;

-- Recreate list_conversation_messages so PostgREST exposes the expanded
-- public.messages composite row (is_forwarded, forwarded_from_message_id).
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

-- Durable idempotency for outbound text requests (prevents duplicate sends on retry).
create table if not exists public.whatsapp_outbound_text_requests (
  connection_id uuid not null references public.whatsapp_connections(id) on delete cascade,
  request_id uuid not null,
  organization_id uuid not null,
  payload_sha256 text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent')),
  external_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (connection_id, request_id),
  constraint whatsapp_outbound_text_request_message_check
    check (
      (status = 'pending' and external_message_id is null)
      or (status = 'sent' and external_message_id is not null)
    ),
  constraint whatsapp_outbound_text_request_sha256_check
    check (payload_sha256 ~ '^[0-9a-f]{64}$')
);

alter table public.whatsapp_outbound_text_requests enable row level security;
revoke all on public.whatsapp_outbound_text_requests from public, anon, authenticated;
grant select, insert, update, delete on public.whatsapp_outbound_text_requests to service_role;

create or replace function public.claim_whatsapp_outbound_text_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_payload_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_payload_sha256 is null
     or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_text_requests (
    connection_id, request_id, organization_id, payload_sha256
  )
  select wc.id, p_request_id, wc.organization_id, p_payload_sha256
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select r.status, r.external_message_id, r.payload_sha256
  into current_request
  from public.whatsapp_outbound_text_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', inserted_count = 1,
    'payloadMismatch', current_request.payload_sha256 <> p_payload_sha256,
    'status', current_request.status,
    'messageId', current_request.external_message_id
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
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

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

create or replace function public.release_whatsapp_outbound_text_request(
  p_connection_id uuid,
  p_request_id uuid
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
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_text_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$$;

revoke all on function public.claim_whatsapp_outbound_text_request(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.release_whatsapp_outbound_text_request(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.claim_whatsapp_outbound_text_request(uuid, uuid, text)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  to service_role;
grant execute on function public.release_whatsapp_outbound_text_request(uuid, uuid)
  to service_role;

-- Service-role RPC to mark an ingested message as forwarded and optionally link
-- its same-tenant origin message without modifying the original message.
create or replace function public.mark_baileys_message_forwarded(
  p_connection_id uuid,
  p_chat_jid text,
  p_external_message_id text,
  p_forwarded_from_message_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_conversation_id uuid;
  v_source_id uuid;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_chat_jid is null
     or p_external_message_id is null then
    raise exception 'invalid_forward_metadata' using errcode = '22023';
  end if;

  select c.id, c.organization_id
    into v_conversation_id, v_org_id
  from public.conversations c
  where c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = p_chat_jid;

  if v_conversation_id is null or v_org_id is null then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  if p_forwarded_from_message_id is not null then
    select src.id
      into v_source_id
    from public.messages src
    where src.id = p_forwarded_from_message_id
      and src.organization_id = v_org_id;

    if v_source_id is null then
      raise exception 'cross_tenant_forward_reference' using errcode = '42501';
    end if;
  end if;

  update public.messages m
  set
    is_forwarded = true,
    forwarded_from_message_id = coalesce(v_source_id, m.forwarded_from_message_id)
  where m.conversation_id = v_conversation_id
    and m.organization_id = v_org_id
    and m.external_message_id = p_external_message_id;

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.mark_baileys_message_forwarded(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.mark_baileys_message_forwarded(uuid, text, text, uuid)
  to service_role;

-- Tenant-scoped authorization for forwarding a message from conversation A to B.
-- Validates admin role, same-tenant ownership of source conversation, source
-- connection, source message, target conversation, active target WhatsApp
-- connection, and direct target customer E.164 phone.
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
  v_target_connection_id uuid;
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

  -- Validate source conversation and its owning WhatsApp connection in the same org.
  select c.whatsapp_connection_id
    into v_source_connection_id
  from public.conversations c
  where c.id = p_source_conversation_id
    and c.organization_id = v_org_id;

  if v_source_connection_id is null or not exists (
    select 1
    from public.whatsapp_connections wc
    where wc.id = v_source_connection_id
      and wc.organization_id = v_org_id
  ) then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  -- Validate source message belongs to source conversation and same org.
  select
    m.id,
    m.message_type::text as message_type,
    m.content,
    m.media_storage_path,
    m.media_mime_type,
    m.media_filename,
    m.media_size_bytes,
    m.media_download_status,
    m.media_is_gif
  into v_source_msg
  from public.messages m
  where m.id = p_source_message_id
    and m.conversation_id = p_source_conversation_id
    and m.organization_id = v_org_id;

  if not found then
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

  -- Validate target conversation, chat_type, active connection, and customer E.164 phone.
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

  select wc.connection_status
    into v_target_connection_status
  from public.whatsapp_connections wc
  where wc.id = v_target_connection_id
    and wc.organization_id = v_org_id;

  if not found then
    raise exception 'conversation_not_found' using errcode = '22023';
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
