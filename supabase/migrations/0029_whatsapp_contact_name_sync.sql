-- Keep the origin of customer display names and synchronize names received
-- from the WhatsApp companion session without overwriting CRM-owned labels.

begin;

alter table public.customers
  add column if not exists name_source text not null default 'phone';

-- Existing non-phone labels may have been entered manually in the CRM.
-- Their origin cannot be reconstructed safely, so preserve them as manual.
update public.customers
set name_source = case
  when regexp_replace(name, '[^0-9]', '', 'g')
       = regexp_replace(phone_number, '[^0-9]', '', 'g') then 'phone'
  else 'manual'
end
where name_source = 'phone';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'customers_name_source_check'
      and conrelid = 'public.customers'::regclass
  ) then
    alter table public.customers
      add constraint customers_name_source_check
      check (name_source in ('phone', 'whatsapp', 'manual'));
  end if;
end $$;

comment on column public.customers.name_source is
  'Origin of the display name: phone fallback, WhatsApp contact metadata, or a manually maintained CRM label.';

create or replace function public.track_customer_name_source()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_role text := coalesce(current_setting('role', true), '');
begin
  if tg_op = 'INSERT' then
    -- A name entered through the CRM is manual even on the first insert.
    -- Only trusted Baileys service writes may create a WhatsApp-sourced name.
    if new.name_source = 'manual' then
      return new;
    elsif new.name = new.phone_number then
      new.name_source := 'phone';
    elsif v_role = 'service_role' then
      new.name_source := 'whatsapp';
    else
      new.name_source := 'manual';
    end if;
    return new;
  end if;

  if new.name is distinct from old.name then
    -- A trusted writer may explicitly set manual to protect a CRM label from
    -- later WhatsApp contact-sync events.
    if new.name_source is distinct from old.name_source and new.name_source = 'manual' then
      return new;
    elsif new.name = new.phone_number then
      new.name_source := 'phone';
    elsif v_role = 'service_role' then
      new.name_source := 'whatsapp';
    else
      new.name_source := 'manual';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists customers_track_name_source on public.customers;
create trigger customers_track_name_source
before insert or update of name, phone_number
on public.customers
for each row
execute function public.track_customer_name_source();

create or replace function public.sync_baileys_contact_names(
  p_connection_id uuid,
  p_contacts jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_updated integer := 0;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null or jsonb_typeof(p_contacts) is distinct from 'array' then
    raise exception 'invalid_contact_sync' using errcode = '22023';
  end if;

  if jsonb_array_length(p_contacts) > 500 then
    raise exception 'too_many_contacts' using errcode = '22023';
  end if;

  select wc.organization_id
    into v_org_id
  from public.whatsapp_connections wc
  join public.sellers s
    on s.id = wc.seller_id
   and s.organization_id = wc.organization_id
  where wc.id = p_connection_id;

  if v_org_id is null then
    raise exception 'connection_not_found_or_invalid' using errcode = '23503';
  end if;

  with cleaned_contacts as (
    select
      contact.phone_number,
      btrim(
        regexp_replace(
          regexp_replace(contact.display_name, '[[:cntrl:]]', ' ', 'g'),
          '[[:space:]]+', ' ', 'g'
        )
      ) as display_name
    from jsonb_to_recordset(p_contacts) as contact(
      phone_number text,
      display_name text
    )
  ),
  normalized_contacts as (
    select distinct on (contact.phone_number)
      contact.phone_number,
      left(contact.display_name, 120) as display_name
    from cleaned_contacts contact
    where contact.phone_number ~ '^\+[1-9][0-9]{7,14}$'
      and nullif(contact.display_name, '') is not null
      and char_length(contact.display_name) <= 120
      and contact.display_name !~ '^[0-9+ ().:-]+$'
      and regexp_replace(contact.display_name, '\D', '', 'g')
          <> regexp_replace(contact.phone_number, '\D', '', 'g')
    order by contact.phone_number, contact.display_name desc
  )
  update public.customers as customer
  set name = normalized_contacts.display_name,
      name_source = 'whatsapp'
  from normalized_contacts
  where customer.organization_id = v_org_id
    and customer.phone_number = normalized_contacts.phone_number
    and customer.name_source in ('phone', 'whatsapp')
    and customer.name is distinct from normalized_contacts.display_name
    and exists (
      select 1
      from public.conversations conversation
      where conversation.customer_id = customer.id
        and conversation.organization_id = v_org_id
        and conversation.whatsapp_connection_id = p_connection_id
    );

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.sync_baileys_contact_names(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.sync_baileys_contact_names(uuid, jsonb)
  to service_role;

commit;

notify pgrst, 'reload schema';
