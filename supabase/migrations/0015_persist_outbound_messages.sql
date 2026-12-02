-- Persist inbound customer messages and outbound account messages.
-- Panel sends are issued by the trusted Baileys service and persisted through
-- the same messages.upsert/RPC path as sends from linked WhatsApp devices.

create or replace function public.ingest_baileys_message(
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
  p_media_size_bytes bigint default null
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
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_external_message_id is null
     or length(p_external_message_id) not between 1 and 200
     or p_direction is null or p_direction not in ('inbound', 'outbound')
     or p_message_type is null or p_message_type not in ('text', 'image', 'audio', 'video', 'document')
     or p_customer_phone is null
     or p_customer_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_sent_at is null then
    raise exception 'invalid_message' using errcode = '22023';
  end if;

  select wc.organization_id, wc.seller_id
    into v_org_id, v_seller_id
  from public.whatsapp_connections wc
  join public.sellers s
    on s.id = wc.seller_id
   and s.organization_id = wc.organization_id
  where wc.id = p_connection_id;

  if v_org_id is null or v_seller_id is null then
    raise exception 'connection_not_found_or_invalid' using errcode = '23503';
  end if;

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

  insert into public.conversations (
    organization_id, customer_id, seller_id, whatsapp_connection_id
  )
  values (v_org_id, v_customer_id, v_seller_id, p_connection_id)
  on conflict (organization_id, customer_id, whatsapp_connection_id)
  do update set updated_at = now()
  returning id into v_conversation_id;

  insert into public.messages (
    organization_id, conversation_id, external_message_id, direction,
    message_type, content, media_mime_type, media_filename,
    media_size_bytes, status, sender_name, sent_at
  )
  values (
    v_org_id, v_conversation_id, p_external_message_id,
    p_direction::public.message_direction,
    p_message_type::public.message_type, nullif(left(coalesce(p_content, ''), 65536), ''),
    nullif(left(coalesce(p_media_mime_type, ''), 160), ''),
    nullif(left(coalesce(p_media_filename, ''), 255), ''),
    case when p_media_size_bytes between 0 and 104857600
      then p_media_size_bytes else null end,
    null,
    nullif(left(coalesce(p_sender_name, ''), 120), ''),
    p_sent_at
  )
  on conflict (conversation_id, external_message_id) do nothing
  returning id into v_message_id;

  if v_message_id is null then
    select m.id into v_message_id
    from public.messages m
    where m.conversation_id = v_conversation_id
      and m.external_message_id = p_external_message_id;
    return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id);
  end if;

  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
      unread_count = unread_count + case when p_direction = 'inbound' then 1 else 0 end,
      updated_at = now()
  where id = v_conversation_id
    and organization_id = v_org_id;

  return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id);
end;
$$;

revoke all on function public.ingest_baileys_message(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint
) to service_role;

notify pgrst, 'reload schema';
