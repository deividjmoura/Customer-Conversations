-- =====================================================================
-- 0019_message_history_and_pagination.sql
-- Histórico e contador de não lidas:
--   * marca a origem de cada mensagem (live x history);
--   * ingestão v2 não incrementa não lidas para histórico sincronizado;
--   * índice estável para paginação por (sent_at, id).
-- A RPC antiga (12 parâmetros) permanece intacta para rollback e para
-- serviços ainda não atualizados; a v2 é a usada pelo conector novo.
-- =====================================================================

begin;

-- O default é aplicado como metadado (Postgres 11+), sem reescrever a tabela.
alter table public.messages
  add column if not exists source text not null default 'live';

alter table public.messages
  alter column source set default 'live';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_source_check'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_source_check check (source in ('live', 'history'));
  end if;
end $$;

create index if not exists idx_messages_conversation_sent_id
  on public.messages (conversation_id, sent_at desc, id desc);

commit;

create or replace function public.ingest_baileys_message_v2(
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
  p_source text default 'live'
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
     or p_sent_at is null
     or p_source is null or p_source not in ('live', 'history') then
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
    media_size_bytes, status, sender_name, sent_at, source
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
    p_sent_at,
    p_source
  )
  on conflict (conversation_id, external_message_id) do nothing
  returning id into v_message_id;

  -- Duplicate delivery: nothing new to count, but keep last_message_at correct.
  if v_message_id is null then
    select m.id into v_message_id
    from public.messages m
    where m.conversation_id = v_conversation_id
      and m.external_message_id = p_external_message_id;

    update public.conversations
    set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
        updated_at = now()
    where id = v_conversation_id
      and organization_id = v_org_id;

    return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', true);
  end if;

  -- Historical backfill must not create "unread" badges for messages the
  -- operator never had a chance to read live.
  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
      unread_count = unread_count + case
        when p_source = 'live' and p_direction = 'inbound' then 1
        else 0
      end,
      updated_at = now()
  where id = v_conversation_id
    and organization_id = v_org_id;

  return jsonb_build_object('message_id', v_message_id, 'conversation_id', v_conversation_id, 'deduplicated', false);
end;
$$;

revoke all on function public.ingest_baileys_message_v2(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint, text
) from public, anon, authenticated;
grant execute on function public.ingest_baileys_message_v2(
  uuid, text, text, text, text, text, text, text, timestamptz, text, text, bigint, text
) to service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Paginação estável por (sent_at, id). A janela é "mais antigas que o
-- cursor", sempre dentro da organização do usuário. Evita full scan na
-- interface e mantém a ordem cronológica com desempate determinístico.
-- ---------------------------------------------------------------------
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

revoke all on function public.list_conversation_messages(uuid, integer, timestamptz, uuid) from public, anon;
grant execute on function public.list_conversation_messages(uuid, integer, timestamptz, uuid) to authenticated;

notify pgrst, 'reload schema';
