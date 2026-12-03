-- 0039_whatsapp_connection_purge.sql
-- Exclusão definitiva e coordenada de UMA conexão WhatsApp.
--
-- Modelo de duas chaves:
--   1. `request_whatsapp_connection_purge` é EXCLUSIVA do `service_role`.
--      Usuários `authenticated`/`anon` não têm EXECUTE: a única forma de marcar
--      é a rota do servidor Next.js, que autentica, exige admin, confirma a
--      organização, bloqueia a conexão principal e valida telefone + ciência
--      de irreversibilidade antes de chamar a RPC com um cliente administrativo
--      server-only. A RPC revalida tudo no banco: o solicitante
--      (`p_requested_by`) precisa ser admin da MESMA organização da conexão,
--      o telefone precisa conferir e a conexão não pode estar protegida.
--      A marca (`deletion_requested_at`) é irreversível: nenhum UPDATE
--      posterior é aceito (sem reativação).
--
-- Conexão principal: `private.whatsapp_purge_protected_connections` (sem
-- nenhum grant) registra as conexões protegidas. O serviço Baileys registra a
-- sua principal no boot e cada solicitação registra a principal informada
-- pelo servidor. Conexão registrada nunca é marcada nem purgada — o bloqueio
-- está no trigger da própria tabela, valendo para qualquer caminho.
--
-- Liberações internas (marcar / escrever durante a purga) usam autorizações
-- transacionais em `private.whatsapp_purge_authorizations`, vinculadas ao
-- `txid_current()`. Diferente de `set_config`, não podem ser forjadas por um
-- cliente.
--   2. O serviço Baileys (service_role) só purga conexões marcadas. Ele para a
--      sessão, drena filas, remove credenciais/journals/receipts, apaga os
--      objetos do Storage pelo prefixo exato `<connection_id>/` e, por último,
--      chama `purge_whatsapp_connection_data`, que recusa executar enquanto
--      existir qualquer objeto do prefixo no bucket.
--
-- Isolamento:
--   * todo escopo é pelo UUID da conexão — nunca por telefone de cliente;
--   * mensagens com `origin_connection_id` NULL (legado/não provado, 0038)
--     BLOQUEIAM a exclusão; nada é inferido ou reatribuído;
--   * conversas da conexão em outra organização, mensagens de outra conexão
--     com esta origem e mídia desta conexão referenciada fora dela também
--     bloqueiam;
--   * clientes (`customers`), notas e vendedores são dados da organização e
--     nunca são apagados por esta rotina (FK `conversations.customer_id`
--     cascata: apagar um cliente apagaria conversas de OUTRAS conexões);
--   * enquanto a conexão está em exclusão, triggers recusam novas conversas,
--     mensagens, anexos e pedidos de envio; as RPCs de envio do painel
--     (0028/0037) recusam a conexão.
--
-- Nenhuma instrução desta migration apaga dados existentes: as remoções só
-- acontecem quando as RPCs são chamadas explicitamente.

begin;

alter table public.whatsapp_connections
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_requested_by uuid;

comment on column public.whatsapp_connections.deletion_requested_at is
  'Exclusão definitiva solicitada por um administrador. Irreversível: a conexão fica bloqueada para ingestão, envio, pareamento e reconexão até a purga terminar.';

-- Trilha mínima de auditoria que sobrevive à remoção da conexão. Não guarda
-- telefone, conteúdo nem metadados de mensagens — apenas IDs e contagens.
create table if not exists public.whatsapp_connection_purges (
  connection_id   uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by    uuid,
  requested_at    timestamptz not null default now(),
  purged_at       timestamptz,
  deleted_counts  jsonb not null default '{}'::jsonb
);

alter table public.whatsapp_connection_purges enable row level security;

drop policy if exists whatsapp_connection_purges_admin_select on public.whatsapp_connection_purges;
create policy whatsapp_connection_purges_admin_select
  on public.whatsapp_connection_purges
  for select to authenticated
  using (
    organization_id = private.current_org_id()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

revoke all on table public.whatsapp_connection_purges from public, anon, authenticated;
grant select on table public.whatsapp_connection_purges to authenticated;

-- Conexões protegidas contra exclusão definitiva (a principal). Schema
-- private e nenhum grant: clientes não leem, inserem nem removem.
create table if not exists private.whatsapp_purge_protected_connections (
  connection_id uuid primary key,
  source        text not null check (source in ('service_boot', 'purge_request', 'manual')),
  protected_at  timestamptz not null default now()
);
revoke all on table private.whatsapp_purge_protected_connections from public, anon, authenticated, service_role;

-- Autorizações transacionais: só funções SECURITY DEFINER desta migration
-- escrevem aqui, e só valem dentro da transação que as criou.
create table if not exists private.whatsapp_purge_authorizations (
  connection_id uuid not null,
  purpose       text not null check (purpose in ('request', 'purge')),
  txid          bigint not null,
  primary key (connection_id, purpose)
);
revoke all on table private.whatsapp_purge_authorizations from public, anon, authenticated, service_role;

commit;

-- ---------------------------------------------------------------------
-- Bloqueio de estado: a marca de exclusão só é gravada pela RPC de
-- solicitação e, uma vez gravada, nenhuma coluna da conexão muda mais
-- (status, auto_connect, telefone...). Pareamento/reconexão/status do
-- serviço falham fechados com `connection_deleting`.
-- ---------------------------------------------------------------------
create or replace function private.guard_whatsapp_connection_deletion_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deletion_requested_at is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then
    -- Conexão protegida (principal) nunca recebe a marca, por nenhum caminho.
    if exists (
      select 1 from private.whatsapp_purge_protected_connections p
      where p.connection_id = old.id
    ) then
      raise exception 'primary_connection_protected' using errcode = '42501';
    end if;
    if not exists (
      select 1 from private.whatsapp_purge_authorizations a
      where a.connection_id = old.id
        and a.purpose = 'request'
        and a.txid = txid_current()
    ) then
      raise exception 'purge_request_required' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_whatsapp_connection_deletion_state() from public, anon, authenticated;

drop trigger if exists whatsapp_connections_deletion_state on public.whatsapp_connections;
create trigger whatsapp_connections_deletion_state
  before update on public.whatsapp_connections
  for each row execute function private.guard_whatsapp_connection_deletion_state();

create or replace function private.guard_whatsapp_connection_insert_deletion_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then
    raise exception 'purge_request_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_whatsapp_connection_insert_deletion_state() from public, anon, authenticated;

drop trigger if exists whatsapp_connections_insert_deletion_state on public.whatsapp_connections;
create trigger whatsapp_connections_insert_deletion_state
  before insert on public.whatsapp_connections
  for each row execute function private.guard_whatsapp_connection_insert_deletion_state();

-- Novas escritas em dados da conexão em exclusão são recusadas. Exceção:
-- a própria RPC de purga (autorização transacional privada, não forjável).
create or replace function private.guard_whatsapp_connection_not_deleting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_connection uuid;
begin
  if tg_table_name = 'messages' then
    select c.whatsapp_connection_id into v_connection
    from public.conversations c
    where c.id = new.conversation_id;
  elsif tg_table_name = 'conversations' then
    v_connection := new.whatsapp_connection_id;
  else
    v_connection := new.connection_id;
  end if;

  if v_connection is null then
    return new;
  end if;
  if exists (
    select 1 from private.whatsapp_purge_authorizations a
    where a.connection_id = v_connection
      and a.purpose = 'purge'
      and a.txid = txid_current()
  ) then
    return new;
  end if;
  if exists (
    select 1 from public.whatsapp_connections wc
    where wc.id = v_connection
      and wc.deletion_requested_at is not null
  ) then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_whatsapp_connection_not_deleting() from public, anon, authenticated;

drop trigger if exists conversations_connection_not_deleting on public.conversations;
create trigger conversations_connection_not_deleting
  before insert or update on public.conversations
  for each row execute function private.guard_whatsapp_connection_not_deleting();

drop trigger if exists messages_connection_not_deleting on public.messages;
create trigger messages_connection_not_deleting
  before insert or update on public.messages
  for each row execute function private.guard_whatsapp_connection_not_deleting();

drop trigger if exists outbound_text_requests_connection_not_deleting on public.whatsapp_outbound_text_requests;
create trigger outbound_text_requests_connection_not_deleting
  before insert or update on public.whatsapp_outbound_text_requests
  for each row execute function private.guard_whatsapp_connection_not_deleting();

drop trigger if exists outbound_media_requests_connection_not_deleting on public.whatsapp_outbound_media_requests;
create trigger outbound_media_requests_connection_not_deleting
  before insert or update on public.whatsapp_outbound_media_requests
  for each row execute function private.guard_whatsapp_connection_not_deleting();

-- ---------------------------------------------------------------------
-- Relatório de escopo (somente leitura). Tudo é derivado do UUID da
-- conexão; nenhuma consulta usa telefone de cliente.
-- ---------------------------------------------------------------------
create or replace function private.whatsapp_connection_purge_report(p_connection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_prefix text := p_connection_id::text || '/';
  v_conversations bigint;
  v_cross_tenant bigint;
  v_messages bigint;
  v_media bigint;
  v_unattributed bigint;
  v_foreign_origin bigint;
  v_external_origin bigint;
  v_shared_media bigint;
  v_storage bigint;
  v_forward_links bigint;
  v_text_requests bigint;
  v_media_requests bigint;
  v_customers bigint;
  v_shared_customers bigint;
  v_blockers jsonb := '[]'::jsonb;
begin
  select wc.organization_id into v_org
  from public.whatsapp_connections wc
  where wc.id = p_connection_id;

  select count(*) into v_conversations
  from public.conversations c where c.whatsapp_connection_id = p_connection_id;

  select count(*) into v_cross_tenant
  from public.conversations c
  where c.whatsapp_connection_id = p_connection_id
    and c.organization_id is distinct from v_org;

  select count(*),
         count(*) filter (where m.media_storage_path is not null),
         count(*) filter (where m.origin_connection_id is null),
         count(*) filter (where m.origin_connection_id is not null
                            and m.origin_connection_id <> p_connection_id)
    into v_messages, v_media, v_unattributed, v_foreign_origin
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.whatsapp_connection_id = p_connection_id;

  select count(*) into v_external_origin
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.origin_connection_id = p_connection_id
    and c.whatsapp_connection_id <> p_connection_id;

  select count(*) into v_shared_media
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.whatsapp_connection_id <> p_connection_id
    and m.media_storage_path is not null
    and left(m.media_storage_path, length(v_prefix)) = v_prefix;

  select count(*) into v_storage
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and left(o.name, length(v_prefix)) = v_prefix;

  select count(*) into v_forward_links
  from public.messages other
  join public.conversations oc on oc.id = other.conversation_id
  join public.messages src on src.id = other.forwarded_from_message_id
  join public.conversations sc on sc.id = src.conversation_id
  where sc.whatsapp_connection_id = p_connection_id
    and oc.whatsapp_connection_id <> p_connection_id;

  select count(*) into v_text_requests
  from public.whatsapp_outbound_text_requests r where r.connection_id = p_connection_id;
  select count(*) into v_media_requests
  from public.whatsapp_outbound_media_requests r where r.connection_id = p_connection_id;

  select count(distinct c.customer_id),
         count(distinct c.customer_id) filter (where exists (
           select 1 from public.conversations other
           where other.customer_id = c.customer_id
             and other.whatsapp_connection_id <> p_connection_id))
    into v_customers, v_shared_customers
  from public.conversations c
  where c.whatsapp_connection_id = p_connection_id and c.customer_id is not null;

  if v_unattributed > 0 then
    v_blockers := v_blockers || jsonb_build_array('unattributed_history');
  end if;
  if v_foreign_origin > 0 then
    v_blockers := v_blockers || jsonb_build_array('foreign_origin_history');
  end if;
  if v_external_origin > 0 then
    v_blockers := v_blockers || jsonb_build_array('origin_outside_connection');
  end if;
  if v_cross_tenant > 0 then
    v_blockers := v_blockers || jsonb_build_array('cross_tenant_conversations');
  end if;
  if v_shared_media > 0 then
    v_blockers := v_blockers || jsonb_build_array('shared_media_reference');
  end if;

  return jsonb_build_object(
    'conversations', v_conversations,
    'messages', v_messages,
    'media_messages', v_media,
    'storage_objects', v_storage,
    'outbound_text_requests', v_text_requests,
    'outbound_media_requests', v_media_requests,
    'unattributed_messages', v_unattributed,
    'foreign_origin_messages', v_foreign_origin,
    'origin_outside_connection_messages', v_external_origin,
    'cross_tenant_conversations', v_cross_tenant,
    'shared_media_references', v_shared_media,
    'forwarded_copies_in_other_connections', v_forward_links,
    'customers_linked', v_customers,
    'customers_shared_with_other_connections', v_shared_customers,
    'blockers', v_blockers
  );
end;
$$;
revoke all on function private.whatsapp_connection_purge_report(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Pré-visualização para o painel (admin da mesma organização).
-- ---------------------------------------------------------------------
create or replace function public.get_whatsapp_connection_purge_preflight(p_connection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_role text;
  v_row public.whatsapp_connections%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select p.organization_id, p.role into v_org, v_role
  from public.profiles p where p.id = auth.uid();
  if v_org is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_connection_id is null then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  select wc.* into v_row
  from public.whatsapp_connections wc
  where wc.id = p_connection_id and wc.organization_id = v_org;
  if not found then
    -- Mesmo erro para "não existe" e "outra organização".
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from private.whatsapp_purge_protected_connections p where p.connection_id = v_row.id
  ) then
    raise exception 'primary_connection_protected' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'connection_id', v_row.id,
    'phone_number', v_row.phone_number,
    'deletion_requested_at', v_row.deletion_requested_at,
    'report', private.whatsapp_connection_purge_report(v_row.id)
  );
end;
$$;
revoke all on function public.get_whatsapp_connection_purge_preflight(uuid) from public, anon, authenticated;
grant execute on function public.get_whatsapp_connection_purge_preflight(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Registro da conexão principal (service_role). Chamado pelo serviço Baileys
-- no boot com o seu `WHATSAPP_CONNECTION_ID`. Idempotente; nunca remove.
-- ---------------------------------------------------------------------
create or replace function public.protect_whatsapp_primary_connection(p_connection_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;
  insert into private.whatsapp_purge_protected_connections (connection_id, source)
  values (p_connection_id, 'service_boot')
  on conflict (connection_id) do nothing;
  return jsonb_build_object('connection_id', p_connection_id, 'protected', true);
end;
$$;
revoke all on function public.protect_whatsapp_primary_connection(uuid) from public, anon, authenticated;
grant execute on function public.protect_whatsapp_primary_connection(uuid) to service_role;

-- ---------------------------------------------------------------------
-- Chave 1: solicitação administrativa — SOMENTE service_role.
--
-- A versão anterior desta RPC (uuid, text) era executável por
-- `authenticated`; ela é removida. Agora só o servidor (cliente
-- administrativo server-only) chama, depois de autenticar, exigir admin,
-- confirmar organização, bloquear a principal e validar a confirmação. O
-- banco revalida: solicitante admin da MESMA organização, principal
-- informada pelo servidor e registrada, telefone exato e bloqueios.
-- Idempotente: conexão já marcada devolve o estado atual.
-- ---------------------------------------------------------------------
drop function if exists public.request_whatsapp_connection_purge(uuid, text);

create or replace function public.request_whatsapp_connection_purge(
  p_connection_id uuid,
  p_expected_phone text,
  p_requested_by uuid,
  p_primary_connection_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_role text;
  v_row public.whatsapp_connections%rowtype;
  v_report jsonb;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_requested_by is null
     or p_expected_phone is null or btrim(p_expected_phone) = '' then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;
  -- Sem a principal informada pelo servidor não há como provar que o alvo
  -- não é ela: falha fechada.
  if p_primary_connection_id is null then
    raise exception 'primary_connection_unconfigured' using errcode = '42501';
  end if;

  -- Persiste a principal informada pelo servidor (proteção duradoura).
  insert into private.whatsapp_purge_protected_connections (connection_id, source)
  values (p_primary_connection_id, 'purge_request')
  on conflict (connection_id) do nothing;

  if p_connection_id = p_primary_connection_id or exists (
    select 1 from private.whatsapp_purge_protected_connections p
    where p.connection_id = p_connection_id
  ) then
    raise exception 'primary_connection_protected' using errcode = '42501';
  end if;

  -- Revalidação do solicitante no banco: admin com organização definida.
  select p.organization_id, p.role into v_org, v_role
  from public.profiles p where p.id = p_requested_by;
  if v_org is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  -- Mesma organização; "não existe" e "outra organização" são indistinguíveis.
  select wc.* into v_row
  from public.whatsapp_connections wc
  where wc.id = p_connection_id and wc.organization_id = v_org
  for update;
  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;
  if v_row.phone_number is distinct from btrim(p_expected_phone) then
    raise exception 'phone_confirmation_mismatch' using errcode = '22023';
  end if;

  v_report := private.whatsapp_connection_purge_report(v_row.id);

  if v_row.deletion_requested_at is not null then
    return jsonb_build_object(
      'connection_id', v_row.id,
      'state', 'deleting',
      'already_requested', true,
      'deletion_requested_at', v_row.deletion_requested_at,
      'report', v_report
    );
  end if;

  if jsonb_array_length(v_report -> 'blockers') > 0 then
    raise exception 'purge_blocked'
      using errcode = '55000', detail = v_report::text;
  end if;

  insert into private.whatsapp_purge_authorizations (connection_id, purpose, txid)
  values (v_row.id, 'request', txid_current())
  on conflict (connection_id, purpose) do update set txid = excluded.txid;

  update public.whatsapp_connections
    set deletion_requested_at = now(),
        deletion_requested_by = p_requested_by,
        auto_connect = false,
        connection_status = 'disconnected',
        disconnected_at = coalesce(disconnected_at, now()),
        updated_at = now()
  where id = v_row.id
  returning * into v_row;

  delete from private.whatsapp_purge_authorizations a
  where a.connection_id = v_row.id and a.purpose = 'request';

  insert into public.whatsapp_connection_purges (connection_id, organization_id, requested_by, requested_at)
  values (v_row.id, v_row.organization_id, p_requested_by, v_row.deletion_requested_at)
  on conflict (connection_id) do nothing;

  return jsonb_build_object(
    'connection_id', v_row.id,
    'state', 'deleting',
    'already_requested', false,
    'deletion_requested_at', v_row.deletion_requested_at,
    'report', v_report
  );
end;
$$;
revoke all on function public.request_whatsapp_connection_purge(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.request_whatsapp_connection_purge(uuid, text, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- Estado para o serviço (service_role). Também responde para conexões já
-- removidas, permitindo verificação final e retry idempotente.
-- ---------------------------------------------------------------------
create or replace function public.get_whatsapp_connection_purge_state(p_connection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.whatsapp_connections%rowtype;
  v_audit public.whatsapp_connection_purges%rowtype;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;

  select wc.* into v_row from public.whatsapp_connections wc where wc.id = p_connection_id;
  select a.* into v_audit from public.whatsapp_connection_purges a where a.connection_id = p_connection_id;

  return jsonb_build_object(
    'connection_id', p_connection_id,
    'exists', v_row.id is not null,
    'phone_number', v_row.phone_number,
    'deletion_requested', v_row.deletion_requested_at is not null,
    'deletion_requested_at', v_row.deletion_requested_at,
    'purge_recorded', v_audit.connection_id is not null,
    'purge_protected', exists (
      select 1 from private.whatsapp_purge_protected_connections p where p.connection_id = p_connection_id
    ),
    'purged_at', v_audit.purged_at,
    'report', private.whatsapp_connection_purge_report(p_connection_id)
  );
end;
$$;
revoke all on function public.get_whatsapp_connection_purge_state(uuid) from public, anon, authenticated;
grant execute on function public.get_whatsapp_connection_purge_state(uuid) to service_role;

-- ---------------------------------------------------------------------
-- Listagem exata dos objetos do Storage da conexão: apenas o prefixo
-- `<uuid>/` do bucket privado. Só é permitida para conexão em exclusão ou
-- cuja purga já foi registrada (nunca para uma conexão ativa).
-- ---------------------------------------------------------------------
create or replace function public.list_whatsapp_connection_media_objects(
  p_connection_id uuid,
  p_limit integer default 500
)
returns table(storage_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_prefix text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.whatsapp_connections wc
    where wc.id = p_connection_id and wc.deletion_requested_at is null
  ) then
    raise exception 'connection_not_deleting' using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.whatsapp_connections wc where wc.id = p_connection_id
  ) and not exists (
    select 1 from public.whatsapp_connection_purges a where a.connection_id = p_connection_id
  ) then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  v_prefix := p_connection_id::text || '/';
  return query
  select o.name::text
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and left(o.name, length(v_prefix)) = v_prefix
  order by o.name
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
end;
$$;
revoke all on function public.list_whatsapp_connection_media_objects(uuid, integer) from public, anon, authenticated;
grant execute on function public.list_whatsapp_connection_media_objects(uuid, integer) to service_role;

-- ---------------------------------------------------------------------
-- Chave 2: remoção relacional (service_role), atômica. Ordem explícita:
-- mensagens → conversas (cascata: acessos de admin, vínculos de tags) →
-- pedidos de envio → conexão. Recusa se: não marcada, telefone divergente,
-- bloqueios de atribuição, ou objetos do Storage ainda presentes.
-- ---------------------------------------------------------------------
create or replace function public.purge_whatsapp_connection_data(
  p_connection_id uuid,
  p_expected_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.whatsapp_connections%rowtype;
  v_report jsonb;
  v_messages bigint;
  v_conversations bigint;
  v_text_requests bigint;
  v_media_requests bigint;
  v_counts jsonb;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_expected_phone is null or btrim(p_expected_phone) = '' then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;

  select wc.* into v_row
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  for update;

  if not found then
    if exists (
      select 1 from public.whatsapp_connection_purges a
      where a.connection_id = p_connection_id and a.purged_at is not null
    ) then
      return jsonb_build_object('connection_id', p_connection_id, 'deleted', true, 'already_deleted', true);
    end if;
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from private.whatsapp_purge_protected_connections p where p.connection_id = v_row.id
  ) then
    raise exception 'primary_connection_protected' using errcode = '42501';
  end if;
  if v_row.deletion_requested_at is null then
    raise exception 'connection_not_deleting' using errcode = '55000';
  end if;
  if v_row.phone_number is distinct from btrim(p_expected_phone) then
    raise exception 'phone_confirmation_mismatch' using errcode = '22023';
  end if;

  v_report := private.whatsapp_connection_purge_report(v_row.id);
  if jsonb_array_length(v_report -> 'blockers') > 0 then
    raise exception 'purge_blocked' using errcode = '55000', detail = v_report::text;
  end if;
  if (v_report ->> 'storage_objects')::bigint > 0 then
    raise exception 'storage_not_empty' using errcode = '55000', detail = v_report::text;
  end if;

  insert into private.whatsapp_purge_authorizations (connection_id, purpose, txid)
  values (v_row.id, 'purge', txid_current())
  on conflict (connection_id, purpose) do update set txid = excluded.txid;

  delete from public.messages m
  using public.conversations c
  where c.id = m.conversation_id
    and c.whatsapp_connection_id = v_row.id
    and c.organization_id = v_row.organization_id;
  get diagnostics v_messages = row_count;

  delete from public.conversations c
  where c.whatsapp_connection_id = v_row.id
    and c.organization_id = v_row.organization_id;
  get diagnostics v_conversations = row_count;

  delete from public.whatsapp_outbound_text_requests r where r.connection_id = v_row.id;
  get diagnostics v_text_requests = row_count;
  delete from public.whatsapp_outbound_media_requests r where r.connection_id = v_row.id;
  get diagnostics v_media_requests = row_count;

  delete from public.whatsapp_connections wc where wc.id = v_row.id;

  -- Verificação na mesma transação: qualquer resíduo desfaz tudo.
  if exists (select 1 from public.conversations c where c.whatsapp_connection_id = v_row.id)
     or exists (select 1 from public.messages m where m.origin_connection_id = v_row.id)
     or exists (select 1 from public.whatsapp_connections wc where wc.id = v_row.id) then
    raise exception 'purge_verification_failed' using errcode = '55000';
  end if;

  delete from private.whatsapp_purge_authorizations a
  where a.connection_id = v_row.id and a.purpose = 'purge';

  v_counts := jsonb_build_object(
    'messages', v_messages,
    'conversations', v_conversations,
    'outbound_text_requests', v_text_requests,
    'outbound_media_requests', v_media_requests,
    'connection', 1
  );

  insert into public.whatsapp_connection_purges
    (connection_id, organization_id, requested_by, requested_at, purged_at, deleted_counts)
  values
    (v_row.id, v_row.organization_id, v_row.deletion_requested_by, v_row.deletion_requested_at, now(), v_counts)
  on conflict (connection_id) do update
    set purged_at = excluded.purged_at,
        deleted_counts = excluded.deleted_counts;

  return jsonb_build_object(
    'connection_id', v_row.id,
    'deleted', true,
    'already_deleted', false,
    'counts', v_counts,
    'customers_preserved', (v_report ->> 'customers_linked')::bigint
  );
end;
$$;
revoke all on function public.purge_whatsapp_connection_data(uuid, text) from public, anon, authenticated;
grant execute on function public.purge_whatsapp_connection_data(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- Autorização de envio do painel (0028/0037) recriada com o bloqueio de
-- conexão em exclusão. Corpo idêntico ao original fora desse bloco.
-- ---------------------------------------------------------------------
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

  -- 0039: conexão em exclusão definitiva não envia mais nada.
  if exists (
    select 1
    from public.whatsapp_connections wc
    where wc.id = v_connection_id
      and wc.deletion_requested_at is not null
  ) then
    raise exception 'connection_deleting' using errcode = '55000';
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

  -- 0039: conexão em exclusão definitiva não envia mais nada.
  if exists (
    select 1
    from public.whatsapp_connections wc
    where wc.id = v_connection_id
      and wc.deletion_requested_at is not null
  ) then
    raise exception 'connection_deleting' using errcode = '55000';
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

-- ---------------------------------------------------------------------------
-- Restauração no boot: conexão com exclusão pendente nunca volta sozinha.
-- Mesma assinatura da 0027; só acrescenta o filtro de exclusão pendente.
-- ---------------------------------------------------------------------------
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
    where s.active = true
      and wc.deletion_requested_at is null
    order by wc.created_at asc;
end;
$$;

revoke all on function public.list_baileys_connections() from public, anon, authenticated;
grant execute on function public.list_baileys_connections() to service_role;

notify pgrst, 'reload schema';
