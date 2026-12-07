-- 0050_realtime_ingestion_efficiency.sql
--
-- Reduce Realtime churn during WhatsApp history imports:
-- - avoid rewriting conversation rows when metadata did not change;
-- - duplicate history deliveries no longer emit conversation UPDATE events;
-- - historical messages only advance last_message_at when they are newer;
-- - live inbound messages preserve unread_count and updated_at semantics.
--
-- Also add the composite index used by Baileys delivery-status updates
-- (origin_connection_id + external_message_id + direction).
-- No message/session data is deleted or rewritten.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create index if not exists idx_messages_origin_external_direction
  on public.messages (origin_connection_id, external_message_id, direction);

CREATE OR REPLACE FUNCTION public.ingest_baileys_message_v3(p_connection_id uuid, p_external_message_id text, p_direction text, p_message_type text, p_content text, p_customer_phone text, p_customer_name text, p_sender_name text, p_sent_at timestamp with time zone, p_media_mime_type text DEFAULT NULL::text, p_media_filename text DEFAULT NULL::text, p_media_size_bytes bigint DEFAULT NULL::bigint, p_source text DEFAULT 'live'::text, p_chat_jid text DEFAULT NULL::text, p_chat_type text DEFAULT 'direct'::text, p_chat_name text DEFAULT NULL::text, p_sender_jid text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  on conflict (organization_id, whatsapp_connection_id, chat_jid) do nothing
  returning id into v_conversation_id;

  -- DO NOTHING does not return the conflicting row. Resolve it explicitly so
  -- history replays can avoid no-op UPDATE events without losing the ID.
  if v_conversation_id is null then
    select c.id into v_conversation_id
    from public.conversations c
    where c.organization_id = v_org_id
      and c.whatsapp_connection_id = p_connection_id
      and c.chat_jid = v_chat_jid;

    update public.conversations c
    set customer_id = coalesce(v_customer_id, c.customer_id),
        chat_name = case
          when p_chat_type = 'direct' then null
          else coalesce(v_chat_name, p_customer_name, c.chat_name)
        end,
        updated_at = now()
    where c.id = v_conversation_id
      and (
        c.customer_id is distinct from coalesce(v_customer_id, c.customer_id)
        or c.chat_name is distinct from case
          when p_chat_type = 'direct' then null
          else coalesce(v_chat_name, p_customer_name, c.chat_name)
        end
      );
  end if;

  insert into public.messages (
    organization_id, conversation_id, origin_connection_id, external_message_id, direction,
    message_type, content, media_mime_type, media_filename, media_size_bytes,
    status, sender_name, sender_jid, sent_at, source
  )
  values (
    v_org_id, v_conversation_id, p_connection_id, p_external_message_id,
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
    set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at)
    where id = v_conversation_id
      and organization_id = v_org_id
      and last_message_at is distinct from greatest(coalesce(last_message_at, p_sent_at), p_sent_at);
    return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', true);
  end if;

  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
      unread_count = unread_count + case
        when p_source = 'live' and p_direction = 'inbound' then 1 else 0
      end,
      updated_at = case when p_source = 'live' then now() else updated_at end
  where id = v_conversation_id
    and organization_id = v_org_id
    and (
      p_source = 'live'
      or last_message_at is distinct from greatest(coalesce(last_message_at, p_sent_at), p_sent_at)
    );

  return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', false);
end;
$function$
;

notify pgrst, 'reload schema';
commit;
