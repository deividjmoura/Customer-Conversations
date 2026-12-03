-- 0037_outbound_target_authorization.sql (renumbered from 0034)
-- Autorização de envio com destino tipado (individual | group | broadcast).
--
-- A 0028 (`send_outbound_message`) só representava conversas individuais:
-- exigia um cliente com telefone E.164 e devolvia apenas {connection_id,
-- phone}. Conversas de grupo e listas de transmissão não têm customer
-- (0031) e usam JIDs canônicos (@g.us / @broadcast), então o painel não
-- conseguia autorizar nem representar esses destinos.
--
-- Esta migration NÃO altera a 0028 (instâncias antigas do serviço continuam
-- funcionando durante o rollout) e adiciona `send_outbound_target`, que:
--   * repete as checagens fail-closed da 0028 (usuário autenticado, perfil
--     admin, conversa + conexão na mesma organização do usuário);
--   * resolve o destino a partir de uma fonte confiável (a própria linha da
--     conversa: chat_type/chat_jid/chat_name) — o navegador nunca escolhe
--     conexão nem JID;
--   * valida o JID por tipo de conversa com os MESMES padrões usados pela
--     ingestão (0036) e pelo outbox (0035);
--   * para conversas individuais, exige que o chat_jid seja derivado do
--     telefone validado do cliente (falha fechado em inconsistência);
--   * rejeita `status@broadcast` (atualizações de status não são listas de
--     transmissão).
--
-- Retorno: {connection_id, chat_type, target_jid, phone, chat_name}.
-- `phone` só é preenchido para conversas individuais.

create or replace function public.send_outbound_target(
  p_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $target$
declare
  v_org_id uuid;
  v_connection_id uuid;
  v_chat_type text;
  v_chat_jid text;
  v_chat_name text;
  v_customer_id uuid;
  v_phone text;
  v_profile_role text;
begin
  -- Apenas usuários autenticados buscam autorização.
  if auth.uid() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select p.organization_id, p.role
    into v_org_id, v_profile_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_profile_role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Valida a conversa dentro da organização do usuário.
  select c.organization_id, c.whatsapp_connection_id, c.chat_type,
         c.chat_jid, c.chat_name, c.customer_id
    into v_org_id, v_connection_id, v_chat_type, v_chat_jid, v_chat_name, v_customer_id
  from public.conversations c
  where c.id = p_conversation_id
    and c.organization_id = private.current_org_id();

  if v_org_id is null or v_connection_id is null then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  -- A FK valida a existência do ID, não a coerência do tenant: falhe fechado
  -- se a conversa apontar para uma conexão registrada em outra organização.
  if not exists (
    select 1
    from public.whatsapp_connections wc
    where wc.id = v_connection_id
      and wc.organization_id = v_org_id
  ) then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  v_chat_jid := nullif(btrim(coalesce(v_chat_jid, '')), '');
  if v_chat_jid is null then
    raise exception 'invalid_outbound_target' using errcode = '22023';
  end if;

  v_phone := null;
  if v_chat_type = 'direct' then
    select cu.phone_number
      into v_phone
    from public.customers cu
    where cu.id = v_customer_id
      and cu.organization_id = v_org_id
      and cu.phone_number ~ '^\+[1-9][0-9]{7,14}$';

    if v_phone is null then
      raise exception 'customer_not_found' using errcode = '22023';
    end if;

    -- Em conversa individual o destino precisa ser derivado do telefone
    -- validado do cliente: um chat_jid divergente não é autoritativo.
    if v_chat_jid <> ltrim(v_phone, '+') || '@s.whatsapp.net' then
      raise exception 'invalid_outbound_target' using errcode = '22023';
    end if;
  elsif v_chat_type = 'group' then
    -- Mesmo padrão da ingestão (0036) e do outbox (0035).
    if v_chat_jid !~ '^[0-9-]+@g[.]us$' then
      raise exception 'invalid_outbound_target' using errcode = '22023';
    end if;
  elsif v_chat_type = 'broadcast' then
    -- Listas de transmissão usam <id numérico>@broadcast. `status@broadcast`
    -- é atualização de status e nunca é um destino de lista válido.
    if v_chat_jid !~ '^[0-9-]+@broadcast$' or v_chat_jid = 'status@broadcast' then
      raise exception 'invalid_outbound_target' using errcode = '22023';
    end if;
  else
    raise exception 'invalid_outbound_target' using errcode = '22023';
  end if;

  -- Libera apenas o destino validado para o serviço Baileys.
  return jsonb_build_object(
    'connection_id', v_connection_id,
    'chat_type', v_chat_type,
    'target_jid', v_chat_jid,
    'phone', v_phone,
    'chat_name', nullif(btrim(coalesce(v_chat_name, '')), '')
  );
end;
$target$;

revoke all on function public.send_outbound_target(uuid) from public, anon, authenticated;
grant execute on function public.send_outbound_target(uuid) to authenticated;

notify pgrst, 'reload schema';