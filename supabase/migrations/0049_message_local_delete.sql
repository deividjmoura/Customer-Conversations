-- 0049_message_local_delete.sql
-- Excluir mensagens do painel (exclusão local, #145).
--
-- O Baileys 7.0.0 NÃO expõe método de exclusão de mensagens (nem "para mim",
-- nem "para todos"): a única capacidade de delete é o sync recebido
-- (deleteMessageForMe -> evento messages.delete). Portanto, conforme a issue,
-- esta migração implementa a exclusão APENAS LOCAL (painel), de forma
-- explícita e rotulada — a mensagem é oculta do painel via marcador
-- locally_deleted_at, mas o registro e o audit trail são preservados (não é
-- DELETE físico, nem revogação no WhatsApp).
--
-- Idempotente e não destrutiva: não remove a linha, não apaga mídia nem
-- registros relacionados; apenas marca a ocultação local.

begin;

alter table public.messages
  add column if not exists locally_deleted_at timestamptz;

create index if not exists idx_messages_locally_deleted
  on public.messages (conversation_id, locally_deleted_at desc)
  where locally_deleted_at is not null;

-- list_conversation_messages oculta as mensagens excluídas localmente.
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
      and m.locally_deleted_at is null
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

-- RPC service-role: exclusão local (painel) de uma mensagem. Valida, sob a
-- organização do usuário, a conversa, a mensagem e a permissão, e marca a
-- ocultação local. NÃO revoke a mensagem no WhatsApp (capacidade inexistente
-- no Baileys 7.0.0) — o resultado informa o escopo real (local_only).
-- Retorna jsonb: {deleted:true, message_id, locally_deleted_at, scope:{local_only:true, whatsapp_revoked:false}}
-- Raise: message_not_found / cross_tenant_message_delete / already_locally_deleted.
create or replace function public.locally_delete_message(
  p_conversation_id uuid,
  p_message_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_msg record;
  v_now timestamptz;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_conversation_id is null or p_message_id is null then
    raise exception 'invalid_delete_request' using errcode = '22023';
  end if;

  select c.organization_id
    into v_org_id
  from public.conversations c
  where c.id = p_conversation_id;

  if v_org_id is null then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  select m.id, m.locally_deleted_at
    into v_msg
  from public.messages m
  where m.id = p_message_id
    and m.conversation_id = p_conversation_id
    and m.organization_id = v_org_id;

  if v_msg is null then
    raise exception 'cross_tenant_message_delete' using errcode = '42501';
  end if;

  if v_msg.locally_deleted_at is not null then
    raise exception 'already_locally_deleted' using errcode = '23505';
  end if;

  v_now := now();
  update public.messages m
  set locally_deleted_at = v_now
  where m.id = p_message_id
    and m.conversation_id = p_conversation_id
    and m.organization_id = v_org_id;

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'deleted', true,
    'message_id', v_msg.id,
    'locally_deleted_at', to_jsonb(v_now),
    'scope', jsonb_build_object(
      'local_only', true,
      'whatsapp_revoked', false
    )
  );
end;
$$;

revoke all on function public.locally_delete_message(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.locally_delete_message(uuid, uuid)
  to service_role;

commit;
