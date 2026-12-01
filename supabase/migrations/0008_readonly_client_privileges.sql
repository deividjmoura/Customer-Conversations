-- Least-privilege access for a read-only conversation viewer.
-- Clients can read tenant-scoped data, but cannot mutate application tables.
-- Audit writes remain available only through the SECURITY DEFINER RPC.

begin;

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant update (full_name) on table public.profiles to authenticated;

revoke all on all sequences in schema public from anon, authenticated;

-- Keep future tables/views read-only for authenticated clients by default.
alter default privileges in schema public
  revoke all on tables from anon, authenticated;
alter default privileges in schema public
  grant select on tables to authenticated;
alter default privileges in schema public
  revoke all on sequences from anon, authenticated;

-- Internal helpers are callable only by authenticated sessions where needed.
revoke execute on function public.current_org_id() from public, anon;
grant execute on function public.current_org_id() to authenticated;

revoke execute on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_org_admin(uuid) to authenticated;

-- Trigger execution does not require end-user EXECUTE permission.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

revoke execute on function public.record_admin_access(uuid, text, jsonb) from public, anon;
grant execute on function public.record_admin_access(uuid, text, jsonb) to authenticated;

commit;