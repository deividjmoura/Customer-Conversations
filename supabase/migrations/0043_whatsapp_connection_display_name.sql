-- 0043_whatsapp_connection_display_name.sql
-- Nome visual por conexão. Identidade e autorização continuam usando UUID + tenant.
begin;

alter table public.whatsapp_connections
  add column if not exists display_name text;

alter table public.whatsapp_connections
  drop constraint if exists whatsapp_connections_display_name_length_check;

alter table public.whatsapp_connections
  add constraint whatsapp_connections_display_name_length_check
  check (
    display_name is null
    or (
      display_name = btrim(display_name)
      and char_length(display_name) between 1 and 80
    )
  );

comment on column public.whatsapp_connections.display_name is
  'Rótulo visual opcional definido por um administrador da organização. Nunca é identificador de segurança.';


create or replace function public.rename_whatsapp_connection(
  p_connection_id uuid,
  p_display_name text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_role text;
  v_display_name text := nullif(pg_catalog.btrim(coalesce(p_display_name, '')), '');
  v_deletion_requested_at timestamptz;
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

  if v_display_name is not null and char_length(v_display_name) > 80 then
    raise exception 'invalid_connection_display_name' using errcode = '22023';
  end if;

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
  set display_name = v_display_name
  where wc.id = p_connection_id
    and wc.organization_id = v_org;

  return v_display_name;
end;
$$;

revoke all on function public.rename_whatsapp_connection(uuid, text) from public, anon, authenticated;
grant execute on function public.rename_whatsapp_connection(uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;
