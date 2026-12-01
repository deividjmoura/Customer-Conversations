-- Keep tenant lookup helpers outside the exposed public API schema.
-- The application is a read-only viewer; legacy admin write policies are
-- unnecessary because client roles have no table-level write privileges.

begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select p.organization_id
  from public.profiles p
  where p.id = auth.uid()
  limit 1;
$$;

revoke all on function private.current_org_id() from public, anon;
grant execute on function private.current_org_id() to authenticated;

-- Keep policy predicates tenant-scoped and evaluate stable auth helpers once.
alter policy orgs_select on public.organizations
  using (id = (select private.current_org_id()));

alter policy profiles_select on public.profiles
  using (organization_id = (select private.current_org_id()));

alter policy profiles_update_self on public.profiles
  using (
    id = (select auth.uid())
    and organization_id = (select private.current_org_id())
  )
  with check (
    id = (select auth.uid())
    and organization_id = (select private.current_org_id())
  );

alter policy sellers_select on public.sellers
  using (organization_id = (select private.current_org_id()));

alter policy wc_select on public.whatsapp_connections
  using (organization_id = (select private.current_org_id()));

alter policy customers_select on public.customers
  using (organization_id = (select private.current_org_id()));

alter policy conversations_select on public.conversations
  using (organization_id = (select private.current_org_id()));

alter policy messages_select on public.messages
  using (organization_id = (select private.current_org_id()));

alter policy access_log_select on public.admin_conversation_access
  using (organization_id = (select private.current_org_id()));

alter policy access_log_insert on public.admin_conversation_access
  with check (organization_id = (select private.current_org_id()));

-- Direct client writes are intentionally unsupported by this product.
drop policy if exists conversations_admin_write on public.conversations;
drop policy if exists customers_admin_write on public.customers;
drop policy if exists sellers_admin_write on public.sellers;
drop policy if exists wc_admin_write on public.whatsapp_connections;
drop policy if exists messages_admin_write on public.messages;

-- The audit RPC remains the only client-callable SECURITY DEFINER write.
create or replace function public.record_admin_access(
  p_conversation_id uuid,
  p_action text default 'view',
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    return;
  end if;

  select c.organization_id into v_org
  from public.conversations c
  where c.id = p_conversation_id
    and c.organization_id = private.current_org_id();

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

-- Remove the old public helpers after all policies/RPCs use the private helper.
revoke all on function public.current_org_id() from public, anon, authenticated;
drop function public.current_org_id();

revoke all on function public.is_org_admin(uuid) from public, anon, authenticated;
drop function public.is_org_admin(uuid);

commit;