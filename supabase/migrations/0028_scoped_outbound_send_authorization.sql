-- 0028_scoped_outbound_send_authorization.sql
-- A2: consolida a autorização de envio de mensagem (outbound) em um único
-- RPC com escopo de organização. A rota do painel não confia apenas no
-- papel admin: o RPC valida, sob a organização do usuário autenticado,
-- que a conversa, o cliente e a conexão WhatsApp pertencem à mesma org
-- antes de liberar o connection_id e o telefone para o serviço Baileys.
-- Isso impede envio cross-tenant mesmo com UUID de outra org.

create or replace function public.send_outbound_message(
  p_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $send$
declare
  v_org_id uuid;
  v_connection_id uuid;
  v_phone text;
  v_profile_role text;
begin
  -- Apenas o usuário autenticado (qualquer org) pode buscar a autorização.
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

  -- Valida a conversa, cliente e conexão dentro da organização do usuário.
  select c.organization_id, c.whatsapp_connection_id
    into v_org_id, v_connection_id
  from public.conversations c
  where c.id = p_conversation_id
    and c.organization_id = private.current_org_id();

  if v_org_id is null or v_connection_id is null then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  -- A FK valida a existência do ID, não a coerência do tenant. Falhe fechado
  -- se uma conversa estiver ligada a uma conexão registrada em outra org.
  if not exists (
    select 1
    from public.whatsapp_connections wc
    where wc.id = v_connection_id
      and wc.organization_id = v_org_id
  ) then
    raise exception 'conversation_not_found' using errcode = '22023';
  end if;

  select cu.phone_number
    into v_phone
  from public.customers cu
  where cu.id = (select customer_id from public.conversations where id = p_conversation_id)
    and cu.organization_id = v_org_id
    and cu.phone_number ~ '^\+[1-9][0-9]{7,14}$';

  if v_phone is null then
    raise exception 'customer_not_found' using errcode = '22023';
  end if;

  -- Libera apenas o connection_id e o telefone validados para o serviço.
  return jsonb_build_object(
    'connection_id', v_connection_id,
    'phone', v_phone
  );
end;
$send$;

revoke all on function public.send_outbound_message(uuid) from public, anon, authenticated;
grant execute on function public.send_outbound_message(uuid) to authenticated;

notify pgrst, 'reload schema';
