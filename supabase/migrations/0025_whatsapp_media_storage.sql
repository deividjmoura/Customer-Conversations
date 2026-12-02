-- Private WhatsApp media storage and safe message attachment metadata.
-- Baileys uploads media with the service-role key; authenticated users can
-- only read objects belonging to a connection in their own organization.

begin;

alter table public.messages
  add column if not exists media_storage_path text,
  add column if not exists media_download_status text,
  add column if not exists media_is_gif boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'messages_media_download_status_check'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_media_download_status_check
      check (
        media_download_status is null
        or media_download_status in ('pending', 'ready', 'failed', 'skipped')
      );
  end if;
end
$$;

create or replace function private.set_whatsapp_media_pending()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.message_type in ('image', 'audio', 'video') then
    new.media_download_status := coalesce(new.media_download_status, 'pending');
  else
    new.media_download_status := null;
    new.media_storage_path := null;
    new.media_is_gif := false;
  end if;
  return new;
end;
$$;

drop trigger if exists messages_whatsapp_media_pending on public.messages;
create trigger messages_whatsapp_media_pending
  before insert on public.messages
  for each row execute function private.set_whatsapp_media_pending();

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
    'video/3gpp'
  ]
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists whatsapp_media_read_by_organization on storage.objects;
create policy whatsapp_media_read_by_organization
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'whatsapp-media'
    and exists (
      select 1
      from public.whatsapp_connections wc
      where wc.id::text = (storage.foldername(name))[1]
        and wc.organization_id = (select private.current_org_id())
    )
  );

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
    and m.message_type in ('image', 'audio', 'video');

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

commit;

notify pgrst, 'reload schema';
