-- Enrich WhatsApp customer records with profile pictures without
-- changing message ingestion or making avatar lookup a prerequisite for it.
create or replace function public.sync_baileys_customer_profile(
  p_connection_id uuid,
  p_customer_phone text,
  p_customer_name text default null,
  p_avatar_url text default null
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_updated boolean := false;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_customer_phone is null
     or p_customer_phone !~ '^\\+[1-9][0-9]{7,14}$'
     or (p_avatar_url is not null and p_avatar_url !~* '^https://([a-z0-9-]+\\.)*whatsapp\\.net(/|[?#]|$)') then
    raise exception 'invalid_customer_profile' using errcode = '22023';
  end if;

  update public.customers as customer
  set
    name = case
      when customer.name = customer.phone_number
        and nullif(left(trim(coalesce(p_customer_name, '')), 120), '') is not null
        and nullif(left(trim(coalesce(p_customer_name, '')), 120), '') <> customer.phone_number
      then left(trim(p_customer_name), 120)
      else customer.name
    end,
    avatar_url = coalesce(p_avatar_url, customer.avatar_url)
  where customer.phone_number = p_customer_phone
    and exists (
      select 1
      from public.conversations conversation
      join public.whatsapp_connections connection
        on connection.id = conversation.whatsapp_connection_id
       and connection.organization_id = conversation.organization_id
      where conversation.customer_id = customer.id
        and conversation.whatsapp_connection_id = p_connection_id
        and conversation.organization_id = customer.organization_id
    );

  v_updated := found;
  return v_updated;
end;
$function$;

revoke all on function public.sync_baileys_customer_profile(uuid, text, text, text) from public;
revoke all on function public.sync_baileys_customer_profile(uuid, text, text, text) from anon, authenticated;
grant execute on function public.sync_baileys_customer_profile(uuid, text, text, text) to service_role;
