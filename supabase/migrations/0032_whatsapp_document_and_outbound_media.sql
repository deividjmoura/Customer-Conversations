-- 0032_whatsapp_document_and_outbound_media.sql
-- Reconciles private WhatsApp document media and outbound media idempotency
-- with 0031 (chat_jid + attach_baileys_message_media_v2).
-- Keeps the whatsapp-media bucket private and preserves organization-scoped RLS.

begin;

create or replace function private.set_whatsapp_media_pending()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.message_type in ('image', 'audio', 'video', 'document') then
    new.media_download_status := coalesce(new.media_download_status, 'pending');
  else
    new.media_download_status := null;
    new.media_storage_path := null;
    new.media_is_gif := false;
  end if;
  return new;
end;
$$;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'whatsapp-media',
  'whatsapp-media',
  false,
  26214400,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/heic',
    'audio/ogg',
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/webm',
    'video/mp4',
    'video/3gpp',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/rtf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.attach_baileys_message_media(
  p_connection_id uuid,
  p_external_message_id text,
  p_storage_path text,
  p_media_mime_type text,
  p_media_filename text,
  p_media_size_bytes bigint,
  p_media_is_gif boolean,
  p_status text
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
     or p_external_message_id is null
     or p_status is null
     or p_status not in ('ready', 'failed', 'skipped') then
    raise exception 'invalid_media_update' using errcode = '22023';
  end if;

  if p_status = 'ready' then
    if p_storage_path is null
       or p_storage_path !~ ('^' || p_connection_id::text || '/')
       or p_media_size_bytes is null
       or p_media_size_bytes < 1
       or p_media_size_bytes > 26214400 then
      raise exception 'invalid_media_object' using errcode = '22023';
    end if;
  elsif p_storage_path is not null then
    raise exception 'invalid_media_object' using errcode = '22023';
  end if;

  update public.messages m
  set
    media_storage_path = case when p_status = 'ready' then p_storage_path else null end,
    media_mime_type = coalesce(nullif(left(p_media_mime_type, 160), ''), m.media_mime_type),
    media_filename = coalesce(nullif(left(p_media_filename, 255), ''), m.media_filename),
    media_size_bytes = case
      when p_media_size_bytes between 1 and 26214400 then p_media_size_bytes
      else m.media_size_bytes
    end,
    media_is_gif = coalesce(p_media_is_gif, false),
    media_download_status = p_status
  from public.conversations c
  where m.conversation_id = c.id
    and c.whatsapp_connection_id = p_connection_id
    and m.external_message_id = p_external_message_id
    and m.message_type in ('image', 'audio', 'video', 'document');

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.attach_baileys_message_media(
  uuid, text, text, text, text, bigint, boolean, text
) from public, anon, authenticated;
grant execute on function public.attach_baileys_message_media(
  uuid, text, text, text, text, bigint, boolean, text
) to service_role;

-- Extend v2 RPC (from 0031) to support documents while preserving chat_jid isolation.
create or replace function public.attach_baileys_message_media_v2(
  p_connection_id uuid,
  p_external_message_id text,
  p_storage_path text,
  p_media_mime_type text,
  p_media_filename text,
  p_media_size_bytes bigint,
  p_media_is_gif boolean,
  p_status text,
  p_chat_jid text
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
     or p_external_message_id is null
     or p_chat_jid is null
     or p_status is null
     or p_status not in ('ready', 'failed', 'skipped') then
    raise exception 'invalid_media_update' using errcode = '22023';
  end if;

  if p_status = 'ready' then
    if p_storage_path is null
       or p_storage_path !~ ('^' || p_connection_id::text || '/')
       or p_media_size_bytes is null
       or p_media_size_bytes < 1
       or p_media_size_bytes > 26214400 then
      raise exception 'invalid_media_object' using errcode = '22023';
    end if;
  elsif p_storage_path is not null then
    raise exception 'invalid_media_object' using errcode = '22023';
  end if;

  update public.messages m
  set
    media_storage_path = case when p_status = 'ready' then p_storage_path else null end,
    media_mime_type = coalesce(nullif(left(p_media_mime_type, 160), ''), m.media_mime_type),
    media_filename = coalesce(nullif(left(p_media_filename, 255), ''), m.media_filename),
    media_size_bytes = case
      when p_media_size_bytes between 1 and 26214400 then p_media_size_bytes
      else m.media_size_bytes
    end,
    media_is_gif = coalesce(p_media_is_gif, false),
    media_download_status = p_status
  from public.conversations c
  where m.conversation_id = c.id
    and c.whatsapp_connection_id = p_connection_id
    and c.chat_jid = p_chat_jid
    and m.external_message_id = p_external_message_id
    and m.message_type in ('image', 'audio', 'video', 'document');

  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) from public, anon, authenticated;
grant execute on function public.attach_baileys_message_media_v2(
  uuid, text, text, text, text, bigint, boolean, text, text
) to service_role;

-- Durable idempotency for outbound media requests.
-- A request is claimed before contacting WhatsApp. Ambiguous sends remain pending
-- so a retry cannot accidentally deliver the same attachment twice.
create table if not exists public.whatsapp_outbound_media_requests (
  connection_id uuid not null references public.whatsapp_connections(id) on delete cascade,
  request_id uuid not null,
  organization_id uuid not null,
  media_sha256 text not null,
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
    ),
  constraint whatsapp_outbound_media_request_sha256_check
    check (media_sha256 ~ '^[0-9a-f]{64}$')
);

alter table public.whatsapp_outbound_media_requests enable row level security;
revoke all on public.whatsapp_outbound_media_requests from public, anon, authenticated;
grant select, insert, update, delete on public.whatsapp_outbound_media_requests to service_role;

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
  if p_connection_id is null
     or p_request_id is null
     or p_media_sha256 is null
     or p_media_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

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
$$;

create or replace function public.release_whatsapp_outbound_media_request(
  p_connection_id uuid,
  p_request_id uuid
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
  if p_connection_id is null or p_request_id is null then
    raise exception 'invalid_media_request' using errcode = '22023';
  end if;

  delete from public.whatsapp_outbound_media_requests
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';
  return found;
end;
$$;

create or replace function public.list_orphaned_whatsapp_media(p_limit integer default 100)
returns table(storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  from public, anon, authenticated;
revoke all on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.list_orphaned_whatsapp_media(integer)
  from public, anon, authenticated;

grant execute on function public.claim_whatsapp_outbound_media_request(uuid, uuid, text)
  to service_role;
grant execute on function public.complete_whatsapp_outbound_media_request(uuid, uuid, text, boolean)
  to service_role;
grant execute on function public.release_whatsapp_outbound_media_request(uuid, uuid)
  to service_role;
grant execute on function public.list_orphaned_whatsapp_media(integer)
  to service_role;

commit;

notify pgrst, 'reload schema';
