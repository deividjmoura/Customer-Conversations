-- 0048_message_reply.sql
-- Responder mensagens com referência visual (quote) à mensagem original (#144).
--
-- Adiciona metadados de reply às mensagens e RPCs service-role para:
--   * validar, sob a organização do usuário, que a mensagem citada pertence à
--     mesma conversa e à mesma organização (não permite referências inventadas
--     ou cross-tenant);
--   * marcar a mensagem enviada como resposta, persistindo a referência à
--     mensagem citada (espelha o padrão de forwarding da 0033).
--
-- A quote VISUAL (sender + trecho) é reconstruída pela aplicação a partir da
-- mensagem citada validada; o campo replied_to_message_id guarda o vínculo
-- durável e idempotente. Idempotente e não destrutiva: não altera mensagens
-- existentes e as colunas têm defaults seguros.

begin;

alter table public.messages
  add column if not exists replied_to_message_id uuid references public.messages(id) on delete set null;

create index if not exists idx_messages_replied_to
  on public.messages (replied_to_message_id)
  where replied_to_message_id is not null;

-- Garantir que a view list_conversation_messages exponha a nova coluna via
-- PostgREST (select m.* já a inclui, mas recria de forma determinística e
-- mantém os grants idênticos, seguindo o padrão da 0033).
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

-- RPC service-role: valida a referência de reply sob a organização do usuário
-- e devolve os campos canônicos da mensagem citada (para a quote visual).
-- Retorna jsonb com {allowed, message_id, message_type, content, sender_name}
-- ou raise exception cross_tenant_reply_reference / reply_reference_not_found.
create or replace function public.authorize_message_reply_reference(
  p_conversation_id uuid,
  p_replied_to_message_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_src record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_conversation_id is null or p_replied_to_message_id is null then
    raise exception 'invalid_reply_reference' using errcode = '22023';
  end if;

  select c.organization_id
    into v_org_id
  from public.conversations c
  where c.id = p_conversation_id;

  if v_org_id is null then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  select src.id, src.external_message_id, src.direction, src.sender_jid,
         src.message_type, src.content, src.sender_name,
         src.media_filename, src.media_mime_type
    into v_src
  from public.messages src
  where src.id = p_replied_to_message_id
    and src.conversation_id = p_conversation_id
    and src.organization_id = v_org_id;

  if v_src is null then
    raise exception 'cross_tenant_reply_reference' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'allowed', true,
    'message_id', v_src.id,
    'external_message_id', v_src.external_message_id,
    'direction', v_src.direction,
    'sender_jid', v_src.sender_jid,
    'message_type', v_src.message_type,
    'content', v_src.content,
    'sender_name', v_src.sender_name,
    'media_filename', v_src.media_filename,
    'media_mime_type', v_src.media_mime_type
  );
end;
$$;

revoke all on function public.authorize_message_reply_reference(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.authorize_message_reply_reference(uuid, uuid)
  to service_role;

-- RPC service-role: marca a mensagem enviada como resposta e persiste a
-- referência à mensagem citada (mesma conversa/org). Espelha
-- mark_baileys_message_forwarded da 0033. Não altera a mensagem citada.
create or replace function public.mark_baileys_message_replied(
  p_connection_id uuid,
  p_chat_jid text,
  p_external_message_id text,
  p_replied_to_message_id uuid default null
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
    raise exception 'invalid_reply_metadata' using errcode = '22023';
  end if;

  select c.id, c.organization_id
    into v_conversation_id, v_org_id
  from public.conversations c
  where c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = p_chat_jid;

  if v_conversation_id is null or v_org_id is null then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  if p_replied_to_message_id is not null then
    select src.id
      into v_source_id
    from public.messages src
    where src.id = p_replied_to_message_id
      and src.conversation_id = v_conversation_id
      and src.organization_id = v_org_id;

    if v_source_id is null then
      raise exception 'cross_tenant_reply_reference' using errcode = '42501';
    end if;
  end if;

  update public.messages m
  set replied_to_message_id = coalesce(v_source_id, m.replied_to_message_id)
  where m.conversation_id = v_conversation_id
    and m.organization_id = v_org_id
    and m.external_message_id = p_external_message_id;

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.mark_baileys_message_replied(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.mark_baileys_message_replied(uuid, text, text, uuid)
  to service_role;

commit;
