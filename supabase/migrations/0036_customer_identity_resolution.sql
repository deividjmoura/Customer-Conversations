-- 0036 (renumbered from 0033): Unified customer identity resolution (names, avatars, display order).
--
-- Identity model (single source of truth):
--   * public.customers.phone_number is the canonical E.164 identity
--     ('+<digits>', 8-15 digits). WhatsApp LIDs (@lid) are resolved to
--     phone JIDs by the Baileys service BEFORE persistence, so every
--     inbound message lands on the same customer row regardless of the
--     identifier the transport used. Groups/broadcasts keep their JID as
--     chat identity and never invent a customer.
--   * public.customers.name_source ('phone' | 'whatsapp' | 'manual', added
--     by 0029) is the precedence flag: 'manual' means an administrator
--     typed the label, and automatic syncs must NEVER overwrite it.
--
-- This migration replaces the rigid name rules inherited from 0030/0031,
-- which only refreshed a name while it still equalled the phone number and
-- therefore froze stale labels forever:
--   * manual names are preserved (never overwritten by WhatsApp syncs),
--   * 'phone' and 'whatsapp' names are refreshed whenever a WhatsApp-sourced
--     name arrives (contact label first, push name as enrichment),
--   * a valid existing avatar_url is never replaced by NULL when the
--     profile-picture lookup fails or the contact has no photo.
--
-- conversation_summaries gains an explicit display precedence for direct
-- chats (1. resolved name — manual or WhatsApp-sourced, 2. formatted phone,
-- 3. placeholder) plus customer_name_source for UI transparency, and the
-- customers table joins the Realtime publication so avatars filled in later
-- by the asynchronous profile worker update open dashboards immediately.

begin;

-- ---------------------------------------------------------------------
-- sync_baileys_customer_profile (same signature, resolved name rules)
-- ---------------------------------------------------------------------
create or replace function public.sync_baileys_customer_profile(
  p_connection_id uuid,
  p_customer_phone text,
  p_customer_name text default null,
  p_avatar_url text default null
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_updated boolean := false;
  v_name text := nullif(left(trim(coalesce(p_customer_name, '')), 120), '');
  v_avatar text := null;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_customer_phone is null
     or p_customer_phone !~ '^\+[1-9][0-9]{7,14}$'
     or (p_avatar_url is not null and p_avatar_url !~* '^https://([a-z0-9-]+\.)*whatsapp\.net(/|[?#]|$)') then
    raise exception 'invalid_customer_profile' using errcode = '22023';
  end if;

  -- A profile picture lookup that fails must never wipe a valid avatar:
  -- the coalesce below keeps the previous value when the new one is NULL.
  v_avatar := nullif(p_avatar_url, '');

  update public.customers as customer
  set
    name = case
      -- 1º manual label (administrator-owned) is never overwritten.
      when customer.name_source = 'manual' then customer.name
      -- No WhatsApp-sourced name in this event: keep the current one.
      when v_name is null then customer.name
      -- A formatted phone number is not a name.
      when v_name = customer.phone_number then customer.name
      -- 2º/3º precedence: WhatsApp contact label or push name refreshes
      -- stale 'phone'/'whatsapp' names instead of freezing them.
      else v_name
    end,
    name_source = case
      when customer.name_source = 'manual' then customer.name_source
      when v_name is null or v_name = customer.phone_number then customer.name_source
      else 'whatsapp'
    end,
    avatar_url = coalesce(v_avatar, customer.avatar_url)
  where customer.phone_number = p_customer_phone
    and exists (
      select 1
      from public.conversations conversation
      join public.whatsapp_connections connection
        on connection.id = conversation.whatsapp_connection_id
       and connection.organization_id = conversation.organization_id
      where conversation.customer_id = customer.id
        and conversation.whatsapp_connection_id = p_connection_id
        and conversation.organization_id = customer.organization_id
    );

  v_updated := found;
  return v_updated;
end;
$function$;

revoke all on function public.sync_baileys_customer_profile(uuid, text, text, text) from public;
revoke all on function public.sync_baileys_customer_profile(uuid, text, text, text) from anon, authenticated;
grant execute on function public.sync_baileys_customer_profile(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------
-- ingest_baileys_message_v3 (same signature, resolved customer upsert)
-- ---------------------------------------------------------------------
-- Only the customer upsert block changes with respect to 0031: manual names
-- are preserved and WhatsApp-sourced names refresh stale ones. Everything
-- else (validation, tenant scoping, dedup by (conversation_id,
-- external_message_id), unread accounting) is preserved verbatim.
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
  -- Reconciliação com a main (0034, hotfix de produção): v_reason carrega o
  -- motivo sanitizado do invalid_message (22023), preservando o diagnóstico.
  v_reason text;
  v_customer_name text := nullif(left(trim(coalesce(p_customer_name, '')), 120), '');
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  v_chat_jid := nullif(left(trim(coalesce(p_chat_jid, '')), 200), '');
  if v_chat_jid is null and p_customer_phone ~ '^[+][1-9][0-9]{7,14}$' then
    v_chat_jid := ltrim(p_customer_phone, '+') || '@s.whatsapp.net';
  end if;
  v_chat_name := nullif(left(trim(coalesce(p_chat_name, '')), 120), '');

  -- Reconciliação com a main (0034, hotfix de produção): diagnóstico detalhado
  -- e sanitizado. NÃO regridir para o raise opaco — a reason via detail é o que
  -- permitiu diagnosticar o incidente invalid_message/22023. A resolução de
  -- identidade de cliente (#88) mais abaixo é preservada integralmente.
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
      coalesce(v_customer_name, p_customer_phone),
      p_customer_phone
    )
    on conflict (organization_id, phone_number)
    do update set
      name = case
        -- Manual labels are administrator-owned: never overwrite.
        when existing_customer.name_source = 'manual' then existing_customer.name
        when v_customer_name is null then existing_customer.name
        when v_customer_name = existing_customer.phone_number then existing_customer.name
        -- Refresh stale phone/push names with the newest WhatsApp value.
        else v_customer_name
      end,
      name_source = case
        when existing_customer.name_source = 'manual' then existing_customer.name_source
        when v_customer_name is null or v_customer_name = existing_customer.phone_number then existing_customer.name_source
        else 'whatsapp'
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

revoke all on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message_v3(
  uuid, text, text, text, text, text, text, text, timestamptz,
  text, text, bigint, text, text, text, text, text
) to service_role;

-- ---------------------------------------------------------------------
-- conversation_summaries (explicit display precedence)
-- ---------------------------------------------------------------------
-- Precedence for direct chats:
--   1º resolved customer name (manual label first, WhatsApp contact label
--      or push name behind it — customers.name already carries the winner
--      because the sync rules above never let a lower-precedence source
--      overwrite a manual one),
--   2º formatted phone number (E.164),
--   3º placeholder.
-- Collective chats keep chat_name (group subject / broadcast label).
create or replace view public.conversation_summaries
with (security_invoker = true) as
select
  c.id,
  c.organization_id,
  c.status,
  c.unread_count,
  c.last_message_at,
  c.created_at,
  case
    when c.chat_type <> 'direct' then
      coalesce(nullif(btrim(c.chat_name), ''), 'Conversa WhatsApp')
    else
      coalesce(
        nullif(btrim(cust.name), ''),
        case
          when cust.phone_number ~ '^\+[1-9][0-9]{7,14}$'
            then '+' || regexp_replace(cust.phone_number, '\D', '', 'g')
          else nullif(btrim(coalesce(cust.phone_number, '')), '')
        end,
        'Conversa WhatsApp'
      )
  end as customer_name,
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
  -- Added at the end: CREATE OR REPLACE VIEW may only append columns.
  cust.name_source as customer_name_source
from public.conversations c
left join public.customers cust on cust.id = c.customer_id
join public.sellers s on s.id = c.seller_id
join public.whatsapp_connections wc on wc.id = c.whatsapp_connection_id;

-- ---------------------------------------------------------------------
-- Realtime for customer profile enrichment
-- ---------------------------------------------------------------------
-- The asynchronous profile/avatar worker updates customers minutes after a
-- conversation appears. Publishing the table lets open dashboards react to
-- those updates without a manual refresh; RLS still scopes every row to the
-- subscriber's organization.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.customers;
    exception when duplicate_object then null; end;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;