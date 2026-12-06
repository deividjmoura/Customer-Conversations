-- 0047_whatsapp_connection_read_receipts.sql
-- Opção por conexão para controlar o envio de confirmações de leitura ao
-- WhatsApp. Desligado por padrão, preservando o comportamento atual: a leitura
-- interna do painel continua funcionando e nenhum recibo externo é enviado.
begin;

alter table public.whatsapp_connections
  add column if not exists send_read_receipts boolean not null default false;

comment on column public.whatsapp_connections.send_read_receipts is
  'Controla se a conexão envia confirmações de leitura ao WhatsApp quando o painel marca mensagens como lidas. Desligado por padrão.';

-- Lê a configuração da conexão: usado pelo serviço Baileys (service_role).
create or replace function public.get_whatsapp_connection_read_receipts(
  p_connection_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  select wc.send_read_receipts
    into v_enabled
  from public.whatsapp_connections wc
  where wc.id = p_connection_id;

  if v_enabled is null then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return v_enabled;
end;
$$;

revoke all on function public.get_whatsapp_connection_read_receipts(uuid)
  from public, anon, authenticated;
grant execute on function public.get_whatsapp_connection_read_receipts(uuid)
  to service_role;

-- Define a opção de envios de confirmações de leitura para a conexão.
-- Escopo estrito: administrador da organização da conexão, somente conexões
-- da própria organização e conexões não bloqueadas por exclusão definitiva.
create or replace function public.set_whatsapp_connection_read_receipts(
  p_connection_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_role text;
  v_deletion_requested_at timestamptz;
  v_enabled boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select p.organization_id, p.role
    into v_org, v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  if p_connection_id is null then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  -- A existência e o ownership são validados por FOUND (a select retorna a
  -- linha quando a conexão existe e pertence à organização). deletion_requested_at
  -- ser nulo é o caso normal de conexão ativa, então nunca é usado como
  -- indicador de inexistência.
  select wc.deletion_requested_at
    into v_deletion_requested_at
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
    and wc.organization_id = v_org
  for update;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  if v_deletion_requested_at is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;

  update public.whatsapp_connections wc
  set send_read_receipts = p_enabled,
      updated_at = now()
  where wc.id = p_connection_id
    and wc.organization_id = v_org
  returning wc.send_read_receipts into v_enabled;

  return coalesce(v_enabled, false);
end;
$$;

revoke all on function public.set_whatsapp_connection_read_receipts(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_whatsapp_connection_read_receipts(uuid, boolean)
  to authenticated;

notify pgrst, 'reload schema';

commit;
