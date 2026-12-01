-- =====================================================================
-- 0004_audit_log.sql
-- Registra os acessos administrativos às conversas.
-- A aplicação chama public.record_admin_access(conversation_id)
-- sempre que um administrador abre uma conversa.
-- =====================================================================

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
  -- Apenas usuários autenticados.
  if auth.uid() is null then
    return;
  end if;

  select organization_id into v_org
  from public.conversations
  where id = p_conversation_id;

  if v_org is null then
    return;
  end if;

  insert into public.admin_conversation_access
    (organization_id, user_id, conversation_id, action, metadata)
  values
    (v_org, auth.uid(), p_conversation_id, p_action, p_metadata);
end;
$$;

-- Permite que qualquer usuário da organização veja o próprio log.
grant execute on function public.record_admin_access(uuid, text, jsonb) to authenticated;
grant execute on function public.current_org_id() to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;
