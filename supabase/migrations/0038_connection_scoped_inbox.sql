-- Additive inbox scope and archive. No historical reassignment/backfill.
begin;
alter table public.conversations add column archived_at timestamptz;
create index conversations_inbox_connection_idx
  on public.conversations (whatsapp_connection_id, last_message_at desc) where archived_at is null;

-- Explicit origin supplied by the trusted ingestion RPC, not inferred for legacy rows.
alter table public.messages add column origin_connection_id uuid
  references public.whatsapp_connections(id);
comment on column public.messages.origin_connection_id is
  'Connection explicitly supplied to ingest_baileys_message_v3. NULL means legacy/unproven; never infer a historical origin from the current conversation.';

-- Guard future linkage changes. Existing rows are preserved, not silently repaired.
create function private.guard_message_connection_identity() returns trigger
language plpgsql set search_path = '' as $$
declare v_connection uuid; v_org uuid;
begin
  if tg_op = 'UPDATE' and
    (new.conversation_id is distinct from old.conversation_id
     or new.organization_id is distinct from old.organization_id
     or new.origin_connection_id is distinct from old.origin_connection_id) then
    raise exception 'message_identity_immutable' using errcode = '23514';
  end if;
  select c.whatsapp_connection_id, c.organization_id into v_connection, v_org
    from public.conversations c join public.whatsapp_connections wc
      on wc.id = c.whatsapp_connection_id and wc.organization_id = c.organization_id
    where c.id = new.conversation_id;
  if v_org is distinct from new.organization_id or v_connection is null
    or (new.origin_connection_id is not null and new.origin_connection_id <> v_connection) then
    raise exception 'message_connection_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_message_connection_identity() from public, anon, authenticated;
create trigger messages_connection_identity before insert or update of conversation_id, organization_id, origin_connection_id
  on public.messages for each row execute function private.guard_message_connection_identity();

create function private.guard_conversation_connection_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.whatsapp_connection_id is distinct from old.whatsapp_connection_id
    or new.organization_id is distinct from old.organization_id
    or new.chat_jid is distinct from old.chat_jid then
    raise exception 'conversation_identity_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_conversation_connection_identity() from public, anon, authenticated;
create trigger conversations_connection_identity before update of whatsapp_connection_id, organization_id, chat_jid
  on public.conversations for each row execute function private.guard_conversation_connection_identity();

-- Keep 0024 tenant UPDATE policy; add only the workflow column privilege.
grant update (archived_at) on public.conversations to authenticated;
create function public.set_conversation_archived(p_conversation_id uuid, p_connection_id uuid, p_archived boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_row public.conversations%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_archived is null or p_connection_id is null then raise exception 'invalid_archive_scope' using errcode = '22023'; end if;
  update public.conversations
    set archived_at = case when p_archived then coalesce(archived_at, now()) else null end, updated_at = now()
    where id = p_conversation_id and whatsapp_connection_id = p_connection_id
      and organization_id = private.current_org_id()
    returning * into v_row;
  if not found then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('conversation_id', v_row.id, 'archived_at', v_row.archived_at);
end;
$$;
revoke all on function public.set_conversation_archived(uuid,uuid,boolean) from public, anon;
grant execute on function public.set_conversation_archived(uuid,uuid,boolean) to authenticated;

-- CREATE OR REPLACE preserves existing ownership/grants and column order.
create or replace view public.conversation_summaries
with (security_invoker = true) as
select
  c.id,
  c.organization_id,
  c.status,
  c.unread_count,
  c.last_message_at,
  c.created_at,
  coalesce(c.chat_name, cust.name, 'Conversa WhatsApp') as customer_name,
  coalesce(cust.phone_number, '') as customer_phone,
  cust.avatar_url as customer_avatar,
  s.id as seller_id,
  s.name as seller_name,
  s.avatar_url as seller_avatar,
  wc.phone_number as connection_phone,
  wc.account_type as connection_type,
  wc.connection_status as connection_status,
  (
    select count(*)::int from public.messages m where m.conversation_id = c.id
  ) as message_count,
  (
    select m.content from public.messages m
    where m.conversation_id = c.id order by m.sent_at desc, m.id desc limit 1
  ) as last_message_content,
  (
    select m.message_type from public.messages m
    where m.conversation_id = c.id order by m.sent_at desc, m.id desc limit 1
  ) as last_message_type,
  c.chat_type,
  c.chat_jid,
  c.chat_name,
  c.whatsapp_connection_id,
  c.archived_at
from public.conversations c
left join public.customers cust on cust.id = c.customer_id
join public.sellers s on s.id = c.seller_id
join public.whatsapp_connections wc on wc.id = c.whatsapp_connection_id;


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
