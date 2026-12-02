-- =====================================================================
-- 0018_connection_lifecycle.sql
-- Ciclo de vida explícito por conexão WhatsApp:
--   * auto_connect: conexão desconectada pelo operador não volta sozinha;
--   * resolvedor idempotente de conexão por telefone (reutiliza o registro
--     existente em vez de criar duplicatas ou reescrever outro número);
--   * RPCs administrativas de desconectar/reconectar;
--   * RPC de serviço para listar as conexões restauráveis no boot;
--   * RPC de leitura de conversa (zera o contador de não lidas).
-- Nenhuma instrução aqui apaga dados, credenciais ou mensagens.
--
-- Integração: renumerada de 0016 (branch de estabilização) para 0018 porque
-- a produção já publicou 0016_list_baileys_connections e
-- 0017_whatsapp_connection_realtime. A assinatura de
-- list_baileys_connections muda aqui (colunas connection_id + auto_connect),
-- por isso a função da 0016 é descartada e recriada como SUPERCONJUNTO:
-- além das colunas novas, a resposta preserva as colunas antigas da
-- produção (`id` e `account_type`). Assim o runtime antigo em execução no
-- Railway continua restaurando as sessões (inclusive a principal) mesmo se
-- reiniciar depois que esta migration for aplicada, e o runtime novo
-- continua lendo `connection_id`/`auto_connect`. Os chamadores novos usam
-- `connection_id ?? id`; os antigos usam `id` — nenhum precisa de alteração.
-- =====================================================================

begin;

alter table public.whatsapp_connections
  add column if not exists auto_connect boolean not null default true;

alter table public.whatsapp_connections
  add column if not exists disconnected_at timestamptz;

comment on column public.whatsapp_connections.auto_connect is
  'false quando o operador desconectou explicitamente: o serviço Baileys não deve restaurar a sessão no boot.';

commit;

-- ---------------------------------------------------------------------
-- Resolve (ou cria) a conexão do telefone informado dentro da organização
-- do administrador autenticado. Reutilizar o registro existente é o que
-- permite tentar o pareamento de novo sem duplicar conexão/vendedor.
-- Nunca altera o telefone de uma conexão existente.
-- ---------------------------------------------------------------------
create or replace function public.ensure_whatsapp_connection(
  p_phone_number text,
  p_account_type text default 'business'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare
  v_org_id uuid;
  v_user_name text;
  v_role text;
  v_connection public.whatsapp_connections%rowtype;
  v_seller_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- `NULL not in (...)` avalia para NULL e passaria silenciosamente pela
  -- validação abaixo, produzindo erro obscuro de not-null/enum mais adiante.
  -- Rejeição explícita, no mesmo padrão da 0022.
  if p_account_type is null then
    raise exception 'invalid_account_type' using errcode = '22023';
  end if;

  if p_phone_number is null
     or p_phone_number !~ '^\+[1-9][0-9]{7,14}$'
     or p_account_type not in ('personal', 'business') then
    raise exception 'invalid_connection_details' using errcode = '22023';
  end if;

  select p.organization_id, p.full_name, p.role
    into v_org_id, v_user_name, v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  select wc.* into v_connection
  from public.whatsapp_connections wc
  where wc.organization_id = v_org_id
    and wc.phone_number = p_phone_number
  for update;

  if found then
    update public.whatsapp_connections
      set account_type = p_account_type::public.whatsapp_account_type,
          auto_connect = true,
          disconnected_at = null,
          connection_status = case
            when connection_status = 'connected' then connection_status
            else 'pending'::public.whatsapp_connection_status
          end,
          updated_at = now()
    where id = v_connection.id;

    return jsonb_build_object(
      'connection_id', v_connection.id,
      'seller_id', v_connection.seller_id,
      'created', false
    );
  end if;

  if exists (
    select 1 from public.whatsapp_connections wc
    where wc.phone_number = p_phone_number
  ) then
    raise exception 'phone_already_registered' using errcode = '23505';
  end if;

  insert into public.sellers (organization_id, name, phone, active)
  values (v_org_id, coalesce(nullif(trim(v_user_name), ''), p_phone_number), p_phone_number, true)
  returning id into v_seller_id;

  insert into public.whatsapp_connections (
    organization_id, seller_id, phone_number, account_type, connection_status, auto_connect)
  values (
    v_org_id, v_seller_id, p_phone_number,
    p_account_type::public.whatsapp_account_type, 'pending', true)
  returning * into v_connection;

  return jsonb_build_object(
    'connection_id', v_connection.id,
    'seller_id', v_seller_id,
    'created', true
  );
end;
$$;

revoke all on function public.ensure_whatsapp_connection(text, text) from public, anon;
grant execute on function public.ensure_whatsapp_connection(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Desconexão individual: para de reconectar, NÃO apaga credenciais,
-- mensagens, conversas ou o registro da conexão.
-- ---------------------------------------------------------------------
create or replace function public.disconnect_whatsapp_connection(
  p_connection_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_row public.whatsapp_connections%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select p.organization_id, p.role into v_org_id, v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  update public.whatsapp_connections
    set connection_status = 'disconnected',
        auto_connect = false,
        disconnected_at = now(),
        updated_at = now()
  where id = p_connection_id
    and organization_id = v_org_id
  returning * into v_row;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'connection_id', v_row.id,
    'connection_status', v_row.connection_status,
    'auto_connect', v_row.auto_connect,
    'disconnected_at', v_row.disconnected_at
  );
end;
$$;

revoke all on function public.disconnect_whatsapp_connection(uuid) from public, anon;
grant execute on function public.disconnect_whatsapp_connection(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Reconexão explícita: reabilita a restauração e deixa o estado pendente.
-- ---------------------------------------------------------------------
create or replace function public.enable_whatsapp_connection(
  p_connection_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_row public.whatsapp_connections%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select p.organization_id, p.role into v_org_id, v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  update public.whatsapp_connections
    set auto_connect = true,
        disconnected_at = null,
        connection_status = case
          when connection_status in ('disconnected', 'error')
            then 'pending'::public.whatsapp_connection_status
          else connection_status
        end,
        updated_at = now()
  where id = p_connection_id
    and organization_id = v_org_id
  returning * into v_row;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'connection_id', v_row.id,
    'connection_status', v_row.connection_status,
    'auto_connect', v_row.auto_connect
  );
end;
$$;

revoke all on function public.enable_whatsapp_connection(uuid) from public, anon;
grant execute on function public.enable_whatsapp_connection(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Serviço Baileys: lista somente o necessário para decidir o que restaurar.
-- SUPERCONJUNTO dos dois contratos: além das colunas novas
-- (connection_id, auto_connect), preserva as colunas antigas publicadas
-- pela produção (0016: `id`, `account_type`) para que o runtime antigo em
-- execução continue restaurando sessões caso reinicie após esta migration.
-- CREATE OR REPLACE não pode alterar tipos/colunas de saída, por isso a
-- assinatura anterior é descartada antes de criar a nova. O runtime novo
-- lê `connection_id ?? id` e `auto_connect`; o antigo lê `id` e
-- `account_type` — nenhum precisa de alteração de código.
-- ---------------------------------------------------------------------
drop function if exists public.list_baileys_connections();

create or replace function public.list_baileys_connections()
returns table (
  connection_id uuid,
  phone_number text,
  auto_connect boolean,
  connection_status public.whatsapp_connection_status,
  id uuid,
  account_type text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return query
    select
      wc.id,
      wc.phone_number,
      wc.auto_connect,
      wc.connection_status,
      wc.id,
      wc.account_type::text
    from public.whatsapp_connections wc
    join public.sellers s
      on s.id = wc.seller_id
     and s.organization_id = wc.organization_id
    order by wc.created_at asc;
end;
$$;

revoke all on function public.list_baileys_connections() from public, anon, authenticated;
grant execute on function public.list_baileys_connections() to service_role;

-- ---------------------------------------------------------------------
-- Abrir a conversa zera o contador de não lidas para os membros da org.
-- Idempotente: repetir a chamada não altera nada.
-- ---------------------------------------------------------------------
create or replace function public.mark_conversation_read(
  p_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare
  v_org_id uuid;
  v_row public.conversations%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select c.* into v_row
  from public.conversations c
  where c.id = p_conversation_id
    and c.organization_id = private.current_org_id()
  for update;

  if not found then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;

  if v_row.unread_count <> 0 then
    update public.conversations
      set unread_count = 0,
          updated_at = now()
    where id = v_row.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'conversation_id', v_row.id,
    'unread_count', v_row.unread_count
  );
end;
$$;

revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

notify pgrst, 'reload schema';
