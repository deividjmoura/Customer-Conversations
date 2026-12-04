-- 0042_organization_deletion_legal_acceptance_fk.sql
-- Ao purgar uma conexão como parte da exclusão integral do tenant, a FK
-- legal_acceptances.whatsapp_connection_id (ON DELETE SET NULL) tentava
-- atualizar uma linha enquanto organization_deletion_write_guard bloqueava
-- qualquer UPDATE. Removemos somente os aceites do MESMO tenant e conexão
-- antes da ação referencial. Na exclusão individual, o aceite é preservado
-- e a FK continua definindo whatsapp_connection_id = NULL.

begin;

create or replace function private.purge_connection_legal_acceptances_for_org_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if exists (
    select 1
    from public.organizations o
    where o.id = old.organization_id
      and o.deletion_requested_at is not null
  ) then
    delete from public.legal_acceptances la
    where la.organization_id = old.organization_id
      and la.whatsapp_connection_id = old.id;
  end if;
  return old;
end;
$function$;

revoke all on function private.purge_connection_legal_acceptances_for_org_deletion()
  from public, anon, authenticated, service_role;

drop trigger if exists whatsapp_connection_org_deletion_legal_acceptances
  on public.whatsapp_connections;

create trigger whatsapp_connection_org_deletion_legal_acceptances
before delete on public.whatsapp_connections
for each row
execute function private.purge_connection_legal_acceptances_for_org_deletion();

comment on function private.purge_connection_legal_acceptances_for_org_deletion() is
  'During full organization deletion, removes only legal acceptances owned by the same organization and linked to the connection being purged. Individual connection deletion preserves the acceptance audit.';

notify pgrst, 'reload schema';

commit;
