-- 0041_organization_account_deletion.sql
-- Exclusão integral, autenticada e retomável de uma organização e de todos
-- os usuários que pertencem a ela. A limpeza das sessões/Storage ocorre no
-- serviço Baileys antes da remoção relacional.

begin;

alter table public.organizations
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_requested_by uuid;

comment on column public.organizations.deletion_requested_at is
  'Exclusão integral da organização solicitada por administrador. Irreversível e bloqueia reconexões até a remoção completa.';

create table if not exists private.organization_deletion_authorizations (
  organization_id uuid not null,
  txid bigint not null,
  requested_by uuid not null,
  primary key (organization_id, txid)
);
revoke all on table private.organization_deletion_authorizations from public, anon, authenticated, service_role;

create table if not exists public.organization_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  requested_by uuid not null,
  organization_name text not null,
  organization_slug text not null,
  owner_user_id uuid not null,
  member_user_ids uuid[] not null default '{}',
  remaining_user_ids uuid[] not null default '{}',
  state text not null default 'connections_pending'
    check (state in ('connections_pending','organization_pending','auth_cleanup_pending','owner_cleanup_pending','complete')),
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index if not exists organization_deletion_jobs_one_active
  on public.organization_deletion_jobs (organization_id)
  where state <> 'complete';
alter table public.organization_deletion_jobs enable row level security;
revoke all on table public.organization_deletion_jobs from public, anon, authenticated;
grant select, insert, update on table public.organization_deletion_jobs to service_role;

-- A marca de organização autoriza a marcação coordenada de TODAS as conexões,
-- inclusive a conexão principal protegida. A autorização existe apenas na
-- transação da RPC service_role e não pode ser forjada pelo cliente.
create or replace function private.guard_whatsapp_connection_deletion_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_authorized boolean := false;
begin
  if old.deletion_requested_at is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then
    v_org_authorized := exists (
      select 1 from private.organization_deletion_authorizations a
      where a.organization_id = old.organization_id and a.txid = txid_current()
    );
    if exists (
      select 1 from private.whatsapp_purge_protected_connections p
      where p.connection_id = old.id
    ) and not v_org_authorized then
      raise exception 'primary_connection_protected' using errcode = '42501';
    end if;
    if not v_org_authorized and not exists (
      select 1 from private.whatsapp_purge_authorizations a
      where a.connection_id = old.id and a.purpose = 'request' and a.txid = txid_current()
    ) then
      raise exception 'purge_request_required' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_whatsapp_connection_deletion_state() from public, anon, authenticated;

-- O boot do Baileys não volta a proteger a conexão principal quando a
-- organização já está em exclusão. A proteção continua valendo em todos os
-- demais cenários.
create or replace function public.protect_whatsapp_primary_connection(p_connection_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;
  select organization_id into v_org
  from public.whatsapp_connections where id = p_connection_id;
  if v_org is not null and exists (
    select 1 from public.organizations
    where id = v_org and deletion_requested_at is not null
  ) then
    delete from private.whatsapp_purge_protected_connections where connection_id = p_connection_id;
    return jsonb_build_object('connection_id', p_connection_id, 'protected', false, 'organization_deleting', true);
  end if;
  insert into private.whatsapp_purge_protected_connections (connection_id, source)
  values (p_connection_id, 'service_boot')
  on conflict (connection_id) do nothing;
  return jsonb_build_object('connection_id', p_connection_id, 'protected', true);
end;
$$;
revoke all on function public.protect_whatsapp_primary_connection(uuid) from public, anon, authenticated;
grant execute on function public.protect_whatsapp_primary_connection(uuid) to service_role;

-- Depois que o tenant entra em exclusão, nenhum fluxo comum pode criar
-- novos registros enquanto o serviço limpa sessões e mídias.
create or replace function private.guard_organization_not_deleting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
declare
  v_deleting boolean;
begin
  -- FOR SHARE serializa writes concorrentes com a transação que marca a
  -- organização para exclusão. Um insert/update anterior termina primeiro;
  -- um posterior enxerga a marca e é recusado.
  select o.deletion_requested_at is not null into v_deleting
  from public.organizations o
  where o.id = new.organization_id
  for share;
  if coalesce(v_deleting, false) and not exists (
    select 1 from private.organization_deletion_authorizations a
    where a.organization_id = new.organization_id and a.txid = txid_current()
  ) then
    raise exception 'organization_deleting' using errcode = '55000';
  end if;
  return new;
end;
$guard$;
revoke all on function private.guard_organization_not_deleting() from public, anon, authenticated;

do $do$
declare
  v_table text;
begin
  foreach v_table in array array[
    'profiles','sellers','customers','conversations','messages','whatsapp_connections',
    'admin_conversation_access','conversation_tags','conversation_tag_links',
    'customer_notes','legal_acceptances','organization_invitations','quick_replies',
    'whatsapp_outbound_text_requests','whatsapp_outbound_media_requests'
  ] loop
    execute format('drop trigger if exists organization_deletion_write_guard on public.%I', v_table);
    execute format(
      'create trigger organization_deletion_write_guard before insert or update on public.%I for each row execute function private.guard_organization_not_deleting()',
      v_table
    );
  end loop;
end;
$do$;

-- Prévia legível somente pelo administrador da própria organização.
create or replace function public.get_organization_deletion_preflight(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_profile public.profiles%rowtype;
  v_connections bigint;
  v_members bigint;
  v_conversations bigint;
  v_messages bigint;
  v_storage bigint := 0;
  v_blockers text[] := '{}';
  v_connection record;
  v_report jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into v_profile from public.profiles where id = auth.uid();
  if v_profile.role is distinct from 'admin' or v_profile.organization_id is distinct from p_organization_id then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = p_organization_id;
  if not found then raise exception 'organization_not_found' using errcode = 'P0002'; end if;
  if v_org.owner_user_id is distinct from auth.uid() then
    raise exception 'organization_owner_required' using errcode = '42501';
  end if;
  select count(*) into v_connections from public.whatsapp_connections where organization_id = p_organization_id;
  select count(*) into v_members from public.profiles where organization_id = p_organization_id;
  select count(*) into v_conversations from public.conversations where organization_id = p_organization_id;
  select count(*) into v_messages from public.messages where organization_id = p_organization_id;
  for v_connection in select id from public.whatsapp_connections where organization_id = p_organization_id loop
    v_report := private.whatsapp_connection_purge_report(v_connection.id);
    v_storage := v_storage + coalesce((v_report ->> 'storage_objects')::bigint, 0);
    select coalesce(array_agg(distinct item), '{}') into v_blockers
    from unnest(v_blockers || array(
      select jsonb_array_elements_text(coalesce(v_report -> 'blockers', '[]'::jsonb))
    )) item;
    if exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.media_storage_path like v_connection.id::text || '/%'
        and (m.organization_id <> p_organization_id or c.organization_id <> p_organization_id)
    ) or exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.whatsapp_connection_id = v_connection.id
        and (c.organization_id <> p_organization_id or m.organization_id <> p_organization_id)
    ) or exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.origin_connection_id = v_connection.id
        and c.organization_id <> p_organization_id
    ) or exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      join public.whatsapp_connections origin on origin.id = m.origin_connection_id
      where c.whatsapp_connection_id = v_connection.id
        and origin.organization_id <> p_organization_id
    ) then
      v_blockers := array_append(v_blockers, 'cross_tenant_message_reference');
    end if;
  end loop;
  if exists (
    select 1 from public.customers cust
    join public.conversations c on c.customer_id = cust.id
    where cust.organization_id = p_organization_id and c.organization_id <> p_organization_id
  ) or exists (
    select 1 from public.sellers seller
    join public.conversations c on c.seller_id = seller.id
    where seller.organization_id = p_organization_id and c.organization_id <> p_organization_id
  ) or exists (
    select 1 from public.conversation_tags tag
    join public.conversation_tag_links link on link.tag_id = tag.id
    join public.conversations c on c.id = link.conversation_id
    where tag.organization_id = p_organization_id and c.organization_id <> p_organization_id
  ) or exists (
    select 1 from public.customers cust
    join public.customer_notes note on note.customer_id = cust.id
    where cust.organization_id = p_organization_id and note.organization_id <> p_organization_id
  ) then
    v_blockers := array_append(v_blockers, 'cross_tenant_related_record');
  end if;
  return jsonb_build_object(
    'organizationId', v_org.id,
    'organizationName', v_org.name,
    'organizationSlug', v_org.slug,
    'deletionRequestedAt', v_org.deletion_requested_at,
    'members', v_members,
    'connections', v_connections,
    'conversations', v_conversations,
    'messages', v_messages,
    'storageObjects', v_storage,
    'blockers', to_jsonb(v_blockers)
  );
end;
$$;
revoke all on function public.get_organization_deletion_preflight(uuid) from public, anon;
grant execute on function public.get_organization_deletion_preflight(uuid) to authenticated;

-- Marca a organização e todas as conexões numa única transação. O serviço
-- pode retomar após falha parcial; conexões já purgadas não voltam à lista.
create or replace function public.request_organization_deletion(
  p_requested_by uuid,
  p_expected_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_org public.organizations%rowtype;
  v_job public.organization_deletion_jobs%rowtype;
  v_connection public.whatsapp_connections%rowtype;
  v_report jsonb;
  v_connections jsonb;
  v_members uuid[];
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_requested_by is null or nullif(btrim(p_expected_slug), '') is null then
    raise exception 'invalid_deletion_request' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_requested_by;
  if v_profile.role is distinct from 'admin' or v_profile.organization_id is null then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = v_profile.organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode = 'P0002'; end if;
  if v_org.owner_user_id is distinct from p_requested_by then
    raise exception 'organization_owner_required' using errcode = '42501';
  end if;
  if v_org.slug is distinct from btrim(p_expected_slug) then
    raise exception 'organization_confirmation_mismatch' using errcode = '22023';
  end if;

  select * into v_job from public.organization_deletion_jobs
  where organization_id = v_org.id and state <> 'complete' for update;
  if found then
    if v_job.requested_by <> p_requested_by then raise exception 'deletion_owned_by_another_admin' using errcode = '42501'; end if;
  else
    select coalesce(array_agg(id), '{}') into v_members from public.profiles where organization_id = v_org.id;
    insert into public.organization_deletion_jobs
      (organization_id, requested_by, organization_name, organization_slug, owner_user_id, member_user_ids, remaining_user_ids)
    values (v_org.id, p_requested_by, v_org.name, v_org.slug, p_requested_by, v_members, v_members)
    returning * into v_job;
  end if;

  if v_org.deletion_requested_at is null then
    -- Só referências cruzadas entre organizações bloqueiam uma exclusão
    -- integral. Históricos legados e referências entre conexões do mesmo
    -- tenant são seguros porque TODO o tenant será removido.
    for v_connection in select * from public.whatsapp_connections where organization_id = v_org.id for update loop
      v_report := private.whatsapp_connection_purge_report(v_connection.id);
      if exists (
        select 1 from jsonb_array_elements_text(coalesce(v_report -> 'blockers', '[]'::jsonb)) b
        where b = 'cross_tenant_conversations'
      ) or exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where m.media_storage_path like v_connection.id::text || '/%'
          and (m.organization_id <> v_org.id or c.organization_id <> v_org.id)
      ) or exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where c.whatsapp_connection_id = v_connection.id
          and (c.organization_id <> v_org.id or m.organization_id <> v_org.id)
      ) or exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where m.origin_connection_id = v_connection.id
          and c.organization_id <> v_org.id
      ) or exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        join public.whatsapp_connections origin on origin.id = m.origin_connection_id
        where c.whatsapp_connection_id = v_connection.id
          and origin.organization_id <> v_org.id
      ) then
        raise exception 'organization_cross_tenant_reference' using errcode = '55000';
      end if;
    end loop;

    if exists (
      select 1 from public.customers cust
      join public.conversations c on c.customer_id = cust.id
      where cust.organization_id = v_org.id and c.organization_id <> v_org.id
    ) or exists (
      select 1 from public.sellers seller
      join public.conversations c on c.seller_id = seller.id
      where seller.organization_id = v_org.id and c.organization_id <> v_org.id
    ) or exists (
      select 1 from public.conversation_tags tag
      join public.conversation_tag_links link on link.tag_id = tag.id
      join public.conversations c on c.id = link.conversation_id
      where tag.organization_id = v_org.id and c.organization_id <> v_org.id
    ) or exists (
      select 1 from public.customers cust
      join public.customer_notes note on note.customer_id = cust.id
      where cust.organization_id = v_org.id and note.organization_id <> v_org.id
    ) then
      raise exception 'organization_cross_tenant_reference' using errcode = '55000';
    end if;

    update public.organizations
      set deletion_requested_at = now(), deletion_requested_by = p_requested_by
    where id = v_org.id;

    insert into private.organization_deletion_authorizations (organization_id, txid, requested_by)
    values (v_org.id, txid_current(), p_requested_by)
    on conflict (organization_id, txid) do nothing;

    for v_connection in select * from public.whatsapp_connections where organization_id = v_org.id for update loop
      insert into private.whatsapp_purge_authorizations (connection_id, purpose, txid)
      values (v_connection.id, 'request', txid_current())
      on conflict (connection_id, purpose) do update set txid = excluded.txid;

      update public.whatsapp_connections
        set deletion_requested_at = now(),
            deletion_requested_by = p_requested_by,
            auto_connect = false,
            connection_status = 'disconnected',
            disconnected_at = coalesce(disconnected_at, now()),
            updated_at = now()
      where id = v_connection.id;

      delete from private.whatsapp_purge_authorizations
      where connection_id = v_connection.id and purpose = 'request';

      insert into public.whatsapp_connection_purges
        (connection_id, organization_id, requested_by, requested_at)
      values (v_connection.id, v_org.id, p_requested_by, now())
      on conflict (connection_id) do nothing;
    end loop;

    delete from private.whatsapp_purge_protected_connections
    where connection_id in (select id from public.whatsapp_connections where organization_id = v_org.id);
    delete from private.organization_deletion_authorizations
    where organization_id = v_org.id and txid = txid_current();
    update public.organization_deletion_jobs set state = 'connections_pending', updated_at = now()
    where id = v_job.id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'phone_number', phone_number) order by id), '[]'::jsonb)
    into v_connections
  from public.whatsapp_connections where organization_id = v_org.id;

  select * into v_job from public.organization_deletion_jobs where id = v_job.id;
  return jsonb_build_object(
    'jobId', v_job.id,
    'organizationId', v_org.id,
    'organizationName', v_org.name,
    'organizationSlug', v_org.slug,
    'state', v_job.state,
    'memberUserIds', to_jsonb(v_job.member_user_ids),
    'remainingUserIds', to_jsonb(v_job.remaining_user_ids),
    'connections', v_connections
  );
end;
$$;
revoke all on function public.request_organization_deletion(uuid, text) from public, anon, authenticated;
grant execute on function public.request_organization_deletion(uuid, text) to service_role;

-- Purga de conexão aceita bloqueios internos do mesmo tenant apenas durante
-- uma exclusão integral. Referências realmente cruzadas seguem bloqueadas.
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
  v_deleted bigint;
  v_conversations bigint;
  v_text_requests bigint;
  v_media_requests bigint;
  v_counts jsonb;
  v_organization_deleting boolean := false;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_expected_phone is null or btrim(p_expected_phone) = '' then
    raise exception 'invalid_purge_request' using errcode = '22023';
  end if;
  select wc.* into v_row from public.whatsapp_connections wc where wc.id = p_connection_id for update;
  if not found then
    if exists (select 1 from public.whatsapp_connection_purges a where a.connection_id = p_connection_id and a.purged_at is not null) then
      return jsonb_build_object('connection_id', p_connection_id, 'deleted', true, 'already_deleted', true);
    end if;
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;
  select exists (
    select 1 from public.organizations o where o.id = v_row.organization_id and o.deletion_requested_at is not null
  ) into v_organization_deleting;
  if exists (select 1 from private.whatsapp_purge_protected_connections p where p.connection_id = v_row.id)
     and not v_organization_deleting then
    raise exception 'primary_connection_protected' using errcode = '42501';
  end if;
  if v_row.deletion_requested_at is null then raise exception 'connection_not_deleting' using errcode = '55000'; end if;
  if v_row.phone_number is distinct from btrim(p_expected_phone) then raise exception 'phone_confirmation_mismatch' using errcode = '22023'; end if;

  v_report := private.whatsapp_connection_purge_report(v_row.id);
  if exists (
    select 1 from jsonb_array_elements_text(coalesce(v_report -> 'blockers', '[]'::jsonb)) b
    where (not v_organization_deleting) or b in ('cross_tenant_conversations', 'cross_tenant_message_reference')
  ) then
    raise exception 'purge_blocked' using errcode = '55000', detail = v_report::text;
  end if;
  if (v_report ->> 'storage_objects')::bigint > 0 then raise exception 'storage_not_empty' using errcode = '55000', detail = v_report::text; end if;

  insert into private.whatsapp_purge_authorizations (connection_id, purpose, txid)
  values (v_row.id, 'purge', txid_current())
  on conflict (connection_id, purpose) do update set txid = excluded.txid;

  delete from public.messages m
  using public.conversations c
  where c.id = m.conversation_id and c.whatsapp_connection_id = v_row.id and c.organization_id = v_row.organization_id;
  get diagnostics v_messages = row_count;

  if v_organization_deleting then
    delete from public.messages m
    where m.organization_id = v_row.organization_id and m.origin_connection_id = v_row.id;
    get diagnostics v_deleted = row_count;
    v_messages := v_messages + v_deleted;
  end if;

  delete from public.conversations c where c.whatsapp_connection_id = v_row.id and c.organization_id = v_row.organization_id;
  get diagnostics v_conversations = row_count;

  delete from public.whatsapp_outbound_text_requests r where r.connection_id = v_row.id;
  get diagnostics v_text_requests = row_count;
  delete from public.whatsapp_outbound_media_requests r where r.connection_id = v_row.id;
  get diagnostics v_media_requests = row_count;
  delete from public.whatsapp_connections wc where wc.id = v_row.id;

  if exists (select 1 from public.conversations c where c.whatsapp_connection_id = v_row.id)
     or exists (select 1 from public.messages m where m.origin_connection_id = v_row.id and m.organization_id = v_row.organization_id)
     or exists (select 1 from public.whatsapp_connections wc where wc.id = v_row.id) then
    raise exception 'purge_verification_failed' using errcode = '55000';
  end if;
  delete from private.whatsapp_purge_authorizations where connection_id = v_row.id and purpose = 'purge';

  v_counts := jsonb_build_object('messages', v_messages, 'conversations', v_conversations,
    'outbound_text_requests', v_text_requests, 'outbound_media_requests', v_media_requests, 'connection', 1);
  insert into public.whatsapp_connection_purges
    (connection_id, organization_id, requested_by, requested_at, purged_at, deleted_counts)
  values (v_row.id, v_row.organization_id, v_row.deletion_requested_by, v_row.deletion_requested_at, now(), v_counts)
  on conflict (connection_id) do update set purged_at = excluded.purged_at, deleted_counts = excluded.deleted_counts;
  return jsonb_build_object('connection_id', p_connection_id, 'deleted', true, 'already_deleted', false,
    'counts', v_counts, 'customers_preserved', (v_report ->> 'customers_linked')::bigint);
end;
$$;
revoke all on function public.purge_whatsapp_connection_data(uuid, text) from public, anon, authenticated;
grant execute on function public.purge_whatsapp_connection_data(uuid, text) to service_role;

-- Inventário de exclusões pendentes para o boot do serviço. Se o
-- processo Baileys reiniciar no meio da exclusão, ele não restaura nem aceita
-- operações para conexões que já foram marcadas no banco.
create or replace function public.list_whatsapp_connections_pending_deletion()
returns table(connection_id uuid)
language plpgsql
security definer
set search_path = ''
as $pending$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
    select wc.id
    from public.whatsapp_connections wc
    where wc.deletion_requested_at is not null;
end;
$pending$;
revoke all on function public.list_whatsapp_connections_pending_deletion() from public, anon, authenticated;
grant execute on function public.list_whatsapp_connections_pending_deletion() to service_role;

commit;
