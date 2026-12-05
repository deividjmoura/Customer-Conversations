-- 0046_whatsapp_session_leases.sql
-- Additive Phase 4 migration: Distributed PostgreSQL session lease per connection_id.
-- Prevents Baileys WebSocket split-brain (440 connectionReplaced storms) during
-- rolling deploys or accidental multi-replica execution.

begin;
set local lock_timeout = '10s';

create table if not exists private.whatsapp_session_leases (
  connection_id uuid primary key references public.whatsapp_connections(id) on delete cascade,
  holder_id text not null check (length(btrim(holder_id)) between 1 and 160),
  lease_epoch bigint not null default 1 check (lease_epoch >= 1),
  acquired_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  expires_at timestamptz not null
);

revoke all on table private.whatsapp_session_leases from public, anon, authenticated, service_role;

create index if not exists idx_whatsapp_session_leases_expires
  on private.whatsapp_session_leases (expires_at);

create or replace function public.acquire_whatsapp_session_lease(
  p_connection_id uuid,
  p_holder_id text,
  p_ttl_seconds integer default 90
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holder text := nullif(left(btrim(coalesce(p_holder_id, '')), 160), '');
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 90), 15), 600);
  v_deleting timestamptz;
  v_org_deleting timestamptz;
  v_updated integer;
  v_current record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null or v_holder is null then
    raise exception 'invalid_lease_request' using errcode = '22023';
  end if;

  select wc.deletion_requested_at, o.deletion_requested_at
    into v_deleting, v_org_deleting
  from public.whatsapp_connections wc
  join public.organizations o
    on o.id = wc.organization_id
  where wc.id = p_connection_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  if v_deleting is not null or v_org_deleting is not null then
    raise exception 'connection_deleting' using errcode = '55000';
  end if;

  insert into private.whatsapp_session_leases as existing_lease (
    connection_id, holder_id, lease_epoch, acquired_at, heartbeat_at, expires_at
  )
  values (
    p_connection_id,
    v_holder,
    1,
    now(),
    now(),
    now() + make_interval(secs => v_ttl)
  )
  on conflict (connection_id) do update
  set
    holder_id = excluded.holder_id,
    lease_epoch = case
      when existing_lease.holder_id = excluded.holder_id then existing_lease.lease_epoch
      else existing_lease.lease_epoch + 1
    end,
    acquired_at = case
      when existing_lease.holder_id = excluded.holder_id then existing_lease.acquired_at
      else now()
    end,
    heartbeat_at = now(),
    expires_at = now() + make_interval(secs => v_ttl)
  where existing_lease.holder_id = excluded.holder_id
     or existing_lease.expires_at <= now();

  get diagnostics v_updated = row_count;

  select l.holder_id, l.lease_epoch, l.expires_at
    into v_current
  from private.whatsapp_session_leases l
  where l.connection_id = p_connection_id;

  return jsonb_build_object(
    'acquired', (v_updated = 1 and v_current.holder_id = v_holder),
    'holder_id', v_current.holder_id,
    'lease_epoch', v_current.lease_epoch,
    'expires_at', v_current.expires_at
  );
end;
$$;

create or replace function public.release_whatsapp_session_lease(
  p_connection_id uuid,
  p_holder_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holder text := nullif(left(btrim(coalesce(p_holder_id, '')), 160), '');
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null or v_holder is null then
    raise exception 'invalid_lease_request' using errcode = '22023';
  end if;

  delete from private.whatsapp_session_leases l
  where l.connection_id = p_connection_id
    and l.holder_id = v_holder;

  return found;
end;
$$;

revoke all on function public.acquire_whatsapp_session_lease(uuid, text, integer)
  from public, anon, authenticated;
revoke all on function public.release_whatsapp_session_lease(uuid, text)
  from public, anon, authenticated;

grant execute on function public.acquire_whatsapp_session_lease(uuid, text, integer)
  to service_role;
grant execute on function public.release_whatsapp_session_lease(uuid, text)
  to service_role;

commit;

notify pgrst, 'reload schema';
