-- Allow an administrator to reuse their own WhatsApp connection with a different number.
-- Brazilian local numbers (10/11 digits) are normalized by the API before reaching this RPC.

create or replace function public.register_whatsapp_connection(
  p_connection_id uuid,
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
  v_seller_id uuid;
  v_existing_org uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_phone_number is null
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

  select wc.organization_id, wc.seller_id
    into v_existing_org, v_seller_id
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  for update;

  if found then
    if v_existing_org <> v_org_id then
      raise exception 'connection_id_conflict' using errcode = '23505';
    end if;

    if exists (
      select 1 from public.whatsapp_connections wc
      where wc.phone_number = p_phone_number
        and wc.id <> p_connection_id
    ) then
      raise exception 'phone_already_registered' using errcode = '23505';
    end if;

    update public.whatsapp_connections
      set phone_number = p_phone_number,
          account_type = p_account_type::public.whatsapp_account_type,
          connection_status = 'pending',
          updated_at = now()
    where id = p_connection_id
      and organization_id = v_org_id;

    update public.sellers
      set phone = p_phone_number
    where id = v_seller_id
      and organization_id = v_org_id;

    return jsonb_build_object('connection_id', p_connection_id, 'seller_id', v_seller_id);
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
    id, organization_id, seller_id, phone_number, account_type, connection_status
  ) values (
    p_connection_id, v_org_id, v_seller_id, p_phone_number,
    p_account_type::public.whatsapp_account_type, 'pending'
  );

  return jsonb_build_object('connection_id', p_connection_id, 'seller_id', v_seller_id);
end;
$$;

revoke all on function public.register_whatsapp_connection(uuid, text, text) from public, anon;
grant execute on function public.register_whatsapp_connection(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
