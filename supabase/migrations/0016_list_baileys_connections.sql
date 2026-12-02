-- Add a service-role-only inventory RPC so the Baileys runtime can manage
-- every connection independently without exposing organization data to browsers.
-- This migration is additive and does not modify existing connections or messages.

create or replace function public.list_baileys_connections()
returns table (
  id uuid,
  phone_number text,
  account_type text,
  connection_status text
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
    wc.account_type::text,
    wc.connection_status::text
  from public.whatsapp_connections wc
  join public.sellers s
    on s.id = wc.seller_id
   and s.organization_id = wc.organization_id
  where s.active = true
  order by wc.created_at asc, wc.id asc;
end;
$$;

revoke all on function public.list_baileys_connections() from public, anon, authenticated;
grant execute on function public.list_baileys_connections() to service_role;

notify pgrst, 'reload schema';
