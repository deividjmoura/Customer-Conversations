-- Harden tenant isolation and enforce the read-only message surface.
-- This migration is intentionally additive and does not touch any other project.

-- A user may edit only their own display name. Column-level privileges prevent
-- changing organization_id or role even if a client crafts a direct SQL update.
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update
  using (id = auth.uid() and organization_id = public.current_org_id())
  with check (id = auth.uid() and organization_id = public.current_org_id());

revoke update on table public.profiles from anon, authenticated;
grant update (full_name) on table public.profiles to authenticated;

-- Messages are immutable from all client roles. Future ingestion must use a
-- trusted server-side connector with a narrowly scoped credential.
drop policy if exists messages_admin_write on public.messages;
revoke all on table public.messages from anon;
revoke insert, update, delete, truncate, references, trigger
  on table public.messages from authenticated;
grant select on table public.messages to authenticated;

-- Do not attach newly registered users to whichever tenant happens to be first.
-- Each self-signup gets a distinct organization; invitations/membership flows
-- can be added later with explicit authorization.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_org_id uuid;
  display_name text;
  org_slug text;
begin
  display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Nova organização'
  );
  org_slug := 'org-' || replace(new.id::text, '-', '');

  insert into public.organizations (name, slug)
  values ('Organização de ' || display_name, org_slug)
  returning id into new_org_id;

  insert into public.profiles (id, organization_id, full_name, role)
  values (new.id, new_org_id, display_name, 'admin')
  on conflict (id) do nothing;

  return new;
end;
$$;

-- The audit RPC must not let a user create entries for another tenant's
-- conversation, even though the function runs with its owner's privileges.
create or replace function public.record_admin_access(
  p_conversation_id uuid,
  p_action text default 'view',
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    return;
  end if;

  select organization_id into v_org
  from public.conversations
  where id = p_conversation_id
    and organization_id = public.current_org_id();

  if v_org is null then
    return;
  end if;

  insert into public.admin_conversation_access
    (organization_id, user_id, conversation_id, action, metadata)
  values
    (v_org, auth.uid(), p_conversation_id, p_action, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

revoke all on function public.record_admin_access(uuid, text, jsonb) from public, anon;
grant execute on function public.record_admin_access(uuid, text, jsonb) to authenticated;
