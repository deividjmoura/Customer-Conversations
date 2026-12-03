-- Durable idempotency for outbound media requests.
-- A request is claimed before contacting WhatsApp. Ambiguous sends remain pending
-- so a retry cannot accidentally deliver the same attachment twice.
begin;

create table if not exists public.whatsapp_outbound_media_requests (
  connection_id uuid not null references public.whatsapp_connections(id) on delete cascade,
  request_id uuid not null,
  organization_id uuid not null,
  media_sha256 text not null check (media_sha256 ~ '^[0-9a-f]{64} not null default 'pending'
    check (status in ('pending', 'sent')),
  external_message_id text,
  media_stored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (connection_id, request_id),
  constraint whatsapp_outbound_media_request_message_check
    check (
      (status = 'pending' and external_message_id is null and media_stored = false)
      or (status = 'sent' and external_message_id is not null)
    )
);

alter table public.whatsapp_outbound_media_requests enable row level security;
revoke all on public.whatsapp_outbound_media_requests from public, anon, authenticated;
grant select, insert, update on public.whatsapp_outbound_media_requests to service_role;

drop function if exists public.claim_whatsapp_outbound_media_request(uuid, uuid);

create or replace function public.claim_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_media_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null or p_media_sha256 !~ '^[0-9a-f]{64}

  insert into public.whatsapp_outbound_media_requests (
    connection_id, request_id, organization_id, media_sha256
  )
  select wc.id, p_request_id, wc.organization_id, p_media_sha256
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select r.status, r.external_message_id, r.media_stored, r.media_sha256
  into current_request
  from public.whatsapp_outbound_media_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', inserted_count = 1,
    'payloadMismatch', current_request.media_sha256 <> p_media_sha256,
    'status', current_request.status,
    'messageId', current_request.external_message_id,
    'mediaStored', current_request.media_stored
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text,
  p_media_stored boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_media_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    media_stored = coalesce(p_media_stored, false),
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

  if found then return true; end if;

  update public.whatsapp_outbound_media_requests
  set media_stored = coalesce(p_media_stored, false), updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'sent'
    and external_message_id = p_external_message_id;

  return found;
end;
$;

create or replace function public.release_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_media_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$;

create or replace function public.list_orphaned_whatsapp_media(p_limit integer default 100)
returns table(storage_path text)
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_cleanup_limit' using errcode = '22023';
  end if;

  return query
  select o.name::text
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and o.created_at < now() - interval '1 hour'
    and not exists (
      select 1
      from public.messages m
      where m.media_storage_path = o.name
    )
  order by o.created_at asc
  limit p_limit;
end;
$;

revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text)
  to service_role;
revoke all on function public.list_orphaned_whatsapp_media(integer)
  from public, anon, authenticated;
grant execute on function public.list_orphaned_whatsapp_media(integer)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
revoke all on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;

commit;
notify pgrst, 'reload schema';
),
  status text not null default 'pending'
    check (status in ('pending', 'sent')),
  external_message_id text,
  media_stored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (connection_id, request_id),
  constraint whatsapp_outbound_media_request_message_check
    check (
      (status = 'pending' and external_message_id is null and media_stored = false)
      or (status = 'sent' and external_message_id is not null)
    )
);

alter table public.whatsapp_outbound_media_requests enable row level security;
revoke all on public.whatsapp_outbound_media_requests from public, anon, authenticated;
grant select, insert, update on public.whatsapp_outbound_media_requests to service_role;

create or replace function public.claim_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_media_requests (
    connection_id, request_id, organization_id
  )
  select wc.id, p_request_id, wc.organization_id
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select r.status, r.external_message_id, r.media_stored
  into current_request
  from public.whatsapp_outbound_media_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', inserted_count = 1,
    'status', current_request.status,
    'messageId', current_request.external_message_id,
    'mediaStored', current_request.media_stored
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text,
  p_media_stored boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_media_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    media_stored = coalesce(p_media_stored, false),
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

  if found then return true; end if;

  update public.whatsapp_outbound_media_requests
  set media_stored = coalesce(p_media_stored, false), updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'sent'
    and external_message_id = p_external_message_id;

  return found;
end;
$;

create or replace function public.release_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_media_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$;

create or replace function public.list_orphaned_whatsapp_media(p_limit integer default 100)
returns table(storage_path text)
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_cleanup_limit' using errcode = '22023';
  end if;

  return query
  select o.name::text
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and o.created_at < now() - interval '1 hour'
    and not exists (
      select 1
      from public.messages m
      where m.media_storage_path = o.name
    )
  order by o.created_at asc
  limit p_limit;
end;
$;

revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;
revoke all on function public.list_orphaned_whatsapp_media(integer)
  from public, anon, authenticated;
grant execute on function public.list_orphaned_whatsapp_media(integer)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
revoke all on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;

commit;
notify pgrst, 'reload schema';
 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_media_requests (
    connection_id, request_id, organization_id
  )
  select wc.id, p_request_id, wc.organization_id
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select r.status, r.external_message_id, r.media_stored
  into current_request
  from public.whatsapp_outbound_media_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', inserted_count = 1,
    'status', current_request.status,
    'messageId', current_request.external_message_id,
    'mediaStored', current_request.media_stored
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text,
  p_media_stored boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_media_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    media_stored = coalesce(p_media_stored, false),
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

  if found then return true; end if;

  update public.whatsapp_outbound_media_requests
  set media_stored = coalesce(p_media_stored, false), updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'sent'
    and external_message_id = p_external_message_id;

  return found;
end;
$;

create or replace function public.release_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_media_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$;

create or replace function public.list_orphaned_whatsapp_media(p_limit integer default 100)
returns table(storage_path text)
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_cleanup_limit' using errcode = '22023';
  end if;

  return query
  select o.name::text
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and o.created_at < now() - interval '1 hour'
    and not exists (
      select 1
      from public.messages m
      where m.media_storage_path = o.name
    )
  order by o.created_at asc
  limit p_limit;
end;
$;

revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;
revoke all on function public.list_orphaned_whatsapp_media(integer)
  from public, anon, authenticated;
grant execute on function public.list_orphaned_whatsapp_media(integer)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
revoke all on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;

commit;
notify pgrst, 'reload schema';
),
  status text not null default 'pending'
    check (status in ('pending', 'sent')),
  external_message_id text,
  media_stored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (connection_id, request_id),
  constraint whatsapp_outbound_media_request_message_check
    check (
      (status = 'pending' and external_message_id is null and media_stored = false)
      or (status = 'sent' and external_message_id is not null)
    )
);

alter table public.whatsapp_outbound_media_requests enable row level security;
revoke all on public.whatsapp_outbound_media_requests from public, anon, authenticated;
grant select, insert, update on public.whatsapp_outbound_media_requests to service_role;

create or replace function public.claim_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  current_request record;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  insert into public.whatsapp_outbound_media_requests (
    connection_id, request_id, organization_id
  )
  select wc.id, p_request_id, wc.organization_id
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  on conflict (connection_id, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select r.status, r.external_message_id, r.media_stored
  into current_request
  from public.whatsapp_outbound_media_requests r
  where r.connection_id = p_connection_id
    and r.request_id = p_request_id;

  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'claimed', inserted_count = 1,
    'status', current_request.status,
    'messageId', current_request.external_message_id,
    'mediaStored', current_request.media_stored
  );
end;
$$;

create or replace function public.complete_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text,
  p_media_stored boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_media_requests
  set
    status = 'sent',
    external_message_id = p_external_message_id,
    media_stored = coalesce(p_media_stored, false),
    updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

  if found then return true; end if;

  update public.whatsapp_outbound_media_requests
  set media_stored = coalesce(p_media_stored, false), updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'sent'
    and external_message_id = p_external_message_id;

  return found;
end;
$;

create or replace function public.release_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_media_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$;

create or replace function public.list_orphaned_whatsapp_media(p_limit integer default 100)
returns table(storage_path text)
language plpgsql
security definer
set search_path = ''
as $
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_cleanup_limit' using errcode = '22023';
  end if;

  return query
  select o.name::text
  from storage.objects o
  where o.bucket_id = 'whatsapp-media'
    and o.created_at < now() - interval '1 hour'
    and not exists (
      select 1
      from public.messages m
      where m.media_storage_path = o.name
    )
  order by o.created_at asc
  limit p_limit;
end;
$;

revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;
revoke all on function public.list_orphaned_whatsapp_media(integer)
  from public, anon, authenticated;
grant execute on function public.list_orphaned_whatsapp_media(integer)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
revoke all on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;

commit;
notify pgrst, 'reload schema';
