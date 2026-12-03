-- 0031: model WhatsApp chat identity independently from individual customers.
-- Existing individual conversations are backfilled; no messages or auth sessions are changed.
begin;

alter table public.conversations alter column customer_id drop not null;
alter table public.conversations
  add column if not exists chat_jid text,
  add column if not exists chat_type text not null default 'direct',
  add column if not exists chat_name text;

alter table public.messages add column if not exists sender_jid text;

update public.conversations c
set chat_jid = ltrim(cust.phone_number, '+') || '@s.whatsapp.net',
    chat_type = 'direct',
    chat_name = coalesce(c.chat_name, cust.name)
from public.customers cust
where cust.id = c.customer_id
  and c.chat_jid is null;

alter table public.conversations
  alter column chat_jid set not null;

-- Keep legacy application inserts valid: individual conversations created
-- outside Baileys ingestion receive their canonical JID from the same-tenant customer.
create or replace function private.populate_conversation_chat_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.chat_jid is null and new.customer_id is not null then
    select
      ltrim(customer.phone_number, '+') || '@s.whatsapp.net',
      coalesce(new.chat_name, customer.name)
    into new.chat_jid, new.chat_name
    from public.customers customer
    where customer.id = new.customer_id
      and customer.organization_id = new.organization_id;
    new.chat_type := 'direct';
  end if;

  if new.chat_jid is null then
    raise exception 'conversation_chat_identity_required' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists conversations_populate_chat_identity on public.conversations;
create trigger conversations_populate_chat_identity
  before insert or update of customer_id on public.conversations
  for each row execute function private.populate_conversation_chat_identity();

revoke all on function private.populate_conversation_chat_identity() from public, anon, authenticated;


do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_chat_type_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_chat_type_check
      check (chat_type in ('direct', 'group', 'broadcast'));
  end if;
end $$;

create unique index if not exists uq_conversations_org_connection_chat
  on public.conversations (organization_id, whatsapp_connection_id, chat_jid);
create index if not exists idx_conversations_chat_type
  on public.conversations (organization_id, chat_type, last_message_at desc);
create index if not exists idx_messages_sender_jid
  on public.messages (conversation_id, sender_jid)
  where sender_jid is not null;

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
  c.chat_name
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
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  v_chat_jid := nullif(left(trim(coalesce(p_chat_jid, '')), 200), '');
  if v_chat_jid is null and p_customer_phone ~ '^[+][1-9][0-9]{7,14} then
    v_chat_jid := ltrim(p_customer_phone, '+') || '@s.whatsapp.net';
  end if;
  v_chat_name := nullif(left(trim(coalesce(p_chat_name, '')), 120), '');

  if p_connection_id is null
     or p_external_message_id is null
     or length(p_external_message_id) not between 1 and 200
     or p_direction not in ('inbound', 'outbound')
     or p_message_type not in ('text', 'image', 'audio', 'video', 'document')
     or p_sent_at is null
     or p_source not in ('live', 'history')
     or p_chat_type is null or p_chat_type not in ('direct', 'group', 'broadcast')
     or v_chat_jid is null
     or v_chat_jid = 'status@broadcast'
     or (p_chat_type = 'direct' and (p_customer_phone is null or p_customer_phone !~ '^\+[1-9][0-9]{7,14}$' or v_chat_jid !~ '^[1-9][0-9]{7,14}(@s\.whatsapp\.net)$'))
     or (p_chat_type = 'group' and v_chat_jid !~ '^[0-9-]+@g\.us$')
     or (p_chat_type = 'broadcast' and v_chat_jid !~ '^[0-9-]+@broadcast$') then
    raise exception 'invalid_message' using errcode = '22023';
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
    p_chat_type, coalesce(v_chat_name, p_customer_name))
  on conflict (organization_id, whatsapp_connection_id, chat_jid)
  do update set
    customer_id = coalesce(excluded.customer_id, public.conversations.customer_id),
    chat_name = coalesce(excluded.chat_name, public.conversations.chat_name),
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

revoke all on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) to service_role;

notify pgrst, 'reload schema';
commit;


-- Media attachment v2 resolves the message by the complete chat identity.
-- This avoids collisions when different chats carry the same external message ID.
create or replace function public.attach_baileys_message_media_v2(
  p_connection_id uuid,
  p_external_message_id text,
  p_storage_path text,
  p_media_mime_type text,
  p_media_filename text,
  p_media_size_bytes bigint,
  p_media_is_gif boolean,
  p_status text,
  p_chat_jid text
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
     or p_external_message_id is null
     or p_chat_jid is null
     or p_status is null
     or p_status not in ('ready', 'failed', 'skipped') then
    raise exception 'invalid_media_update' using errcode = '22023';
  end if;

  if p_status = 'ready' then
    if p_storage_path is null
       or p_storage_path !~ ('^' || p_connection_id::text || '/')
       or p_media_size_bytes is null
       or p_media_size_bytes < 1
       or p_media_size_bytes > 26214400 then
      raise exception 'invalid_media_object' using errcode = '22023';
    end if;
  elsif p_storage_path is not null then
    raise exception 'invalid_media_object' using errcode = '22023';
  end if;

  update public.messages m
  set
    media_storage_path = case when p_status = 'ready' then p_storage_path else null end,
    media_mime_type = coalesce(nullif(left(p_media_mime_type, 160), ''), m.media_mime_type),
    media_filename = coalesce(nullif(left(p_media_filename, 255), ''), m.media_filename),
    media_size_bytes = case
      when p_media_size_bytes between 1 and 26214400 then p_media_size_bytes
      else m.media_size_bytes
    end,
    media_is_gif = coalesce(p_media_is_gif, false),
    media_download_status = p_status
  from public.conversations c
  where m.conversation_id = c.id
    and c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = p_chat_jid
    and m.external_message_id = p_external_message_id
    and m.message_type in ('image', 'audio', 'video');

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

revoke all on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) from public, anon, authenticated;
grant execute on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) to service_role;

notify pgrst, 'reload schema';
 then
    v_chat_jid := ltrim(p_customer_phone, '+') || '@s.whatsapp.net';
  end if;
  v_chat_name := nullif(left(trim(coalesce(p_chat_name, '')), 120), '');

  if p_connection_id is null
     or p_external_message_id is null
     or length(p_external_message_id) not between 1 and 200
     or p_direction not in ('inbound', 'outbound')
     or p_message_type not in ('text', 'image', 'audio', 'video', 'document')
     or p_sent_at is null
     or p_source not in ('live', 'history')
     or p_chat_type is null or p_chat_type not in ('direct', 'group', 'broadcast')
     or v_chat_jid is null
     or v_chat_jid = 'status@broadcast'
     or (p_chat_type = 'direct' and (p_customer_phone is null or p_customer_phone !~ '^\+[1-9][0-9]{7,14}$' or v_chat_jid !~ '^[1-9][0-9]{7,14}(@s\.whatsapp\.net)$'))
     or (p_chat_type = 'group' and v_chat_jid !~ '^[0-9-]+@g\.us$')
     or (p_chat_type = 'broadcast' and v_chat_jid !~ '^[0-9-]+@broadcast$') then
    raise exception 'invalid_message' using errcode = '22023';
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
    p_chat_type, coalesce(v_chat_name, p_customer_name))
  on conflict (organization_id, whatsapp_connection_id, chat_jid)
  do update set
    customer_id = coalesce(excluded.customer_id, public.conversations.customer_id),
    chat_name = coalesce(excluded.chat_name, public.conversations.chat_name),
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

revoke all on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) to service_role;

notify pgrst, 'reload schema';
commit;


-- Media attachment v2 resolves the message by the complete chat identity.
-- This avoids collisions when different chats carry the same external message ID.
create or replace function public.attach_baileys_message_media_v2(
  p_connection_id uuid,
  p_external_message_id text,
  p_storage_path text,
  p_media_mime_type text,
  p_media_filename text,
  p_media_size_bytes bigint,
  p_media_is_gif boolean,
  p_status text,
  p_chat_jid text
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
     or p_external_message_id is null
     or p_chat_jid is null
     or p_status is null
     or p_status not in ('ready', 'failed', 'skipped') then
    raise exception 'invalid_media_update' using errcode = '22023';
  end if;

  if p_status = 'ready' then
    if p_storage_path is null
       or p_storage_path !~ ('^' || p_connection_id::text || '/')
       or p_media_size_bytes is null
       or p_media_size_bytes < 1
       or p_media_size_bytes > 26214400 then
      raise exception 'invalid_media_object' using errcode = '22023';
    end if;
  elsif p_storage_path is not null then
    raise exception 'invalid_media_object' using errcode = '22023';
  end if;

  update public.messages m
  set
    media_storage_path = case when p_status = 'ready' then p_storage_path else null end,
    media_mime_type = coalesce(nullif(left(p_media_mime_type, 160), ''), m.media_mime_type),
    media_filename = coalesce(nullif(left(p_media_filename, 255), ''), m.media_filename),
    media_size_bytes = case
      when p_media_size_bytes between 1 and 26214400 then p_media_size_bytes
      else m.media_size_bytes
    end,
    media_is_gif = coalesce(p_media_is_gif, false),
    media_download_status = p_status
  from public.conversations c
  where m.conversation_id = c.id
    and c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = p_chat_jid
    and m.external_message_id = p_external_message_id
    and m.message_type in ('image', 'audio', 'video');

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

revoke all on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) from public, anon, authenticated;
grant execute on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) to service_role;

notify pgrst, 'reload schema';
