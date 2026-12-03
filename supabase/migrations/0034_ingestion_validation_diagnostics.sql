-- Additive diagnostics only. Does not require 0032/0033. Never apply without operator approval.
begin;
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
  v_chat_name text;
  v_reason text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  v_chat_jid := nullif(left(trim(coalesce(p_chat_jid, '')), 200), '');
  if v_chat_jid is null and p_customer_phone ~ '^[+][1-9][0-9]{7,14}$' then
    v_chat_jid := ltrim(p_customer_phone, '+') || '@s.whatsapp.net';
  end if;
  v_chat_name := nullif(left(trim(coalesce(p_chat_name, '')), 120), '');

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

  if p_chat_type = 'direct' then
    insert into public.customers as existing_customer (organization_id, name, phone_number)
    values (
      v_org_id,
      coalesce(nullif(left(trim(p_customer_name), 120), ''), p_customer_phone),
      p_customer_phone
    )
    on conflict (organization_id, phone_number)
    do update set name = case
      when existing_customer.name = existing_customer.phone_number
        and excluded.name <> excluded.phone_number then excluded.name
      else existing_customer.name
    end
    returning id into v_customer_id;
  end if;

  insert into public.conversations (
    organization_id, customer_id, seller_id, whatsapp_connection_id,
    chat_jid, chat_type, chat_name
  )
  values (v_org_id, v_customer_id, v_seller_id, p_connection_id, v_chat_jid,
    p_chat_type, case when p_chat_type = 'direct' then null else coalesce(v_chat_name, p_customer_name) end)
  on conflict (organization_id, whatsapp_connection_id, chat_jid)
  do update set
    customer_id = coalesce(excluded.customer_id, public.conversations.customer_id),
    chat_name = case when p_chat_type = 'direct' then null else coalesce(excluded.chat_name, public.conversations.chat_name) end,
    updated_at = now()
  returning id into v_conversation_id;

  insert into public.messages (
    organization_id, conversation_id, external_message_id, direction,
    message_type, content, media_mime_type, media_filename, media_size_bytes,
    status, sender_name, sender_jid, sent_at, source
  )
  values (
    v_org_id, v_conversation_id, p_external_message_id,
    p_direction::public.message_direction,
    p_message_type::public.message_type,
    nullif(left(coalesce(p_content, ''), 65536), ''),
    nullif(left(coalesce(p_media_mime_type, ''), 160), ''),
    nullif(left(coalesce(p_media_filename, ''), 255), ''),
    case when p_media_size_bytes between 0 and 104857600 then p_media_size_bytes else null end,
    null,
    nullif(left(coalesce(p_sender_name, ''), 120), ''),
    nullif(left(coalesce(p_sender_jid, ''), 200), ''),
    p_sent_at,
    p_source
  )
  on conflict (conversation_id, external_message_id) do nothing
  returning id into v_message_id;

  if v_message_id is null then
    select m.id into v_message_id from public.messages m
    where m.conversation_id = v_conversation_id
      and m.external_message_id = p_external_message_id;
    update public.conversations
    set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
        updated_at = now()
    where id = v_conversation_id and organization_id = v_org_id;
    return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', true);
  end if;

  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
      unread_count = unread_count + case
        when p_source = 'live' and p_direction = 'inbound' then 1 else 0
      end,
      updated_at = now()
  where id = v_conversation_id and organization_id = v_org_id;

  return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', false);
end;
$$;

notify pgrst, 'reload schema';
commit;
