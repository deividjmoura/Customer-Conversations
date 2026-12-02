-- =====================================================================
-- 0027_restore_active_seller_connections.sql
-- Restaura o contrato da 0016 que foi perdido na recriação da 0018:
-- apenas conexões de vendedores ATIVOS são listadas por
-- list_baileys_connections e, portanto, restauradas pelo serviço
-- WhatsApp no boot. A 0018 manteve o join com sellers, mas deixou de
-- filtrar s.active, e o serviço voltou a reativar sessões de
-- vendedores desativados no CRM (regressão).
--
-- Nenhuma linha de whatsapp_connections ou sellers é alterada aqui;
-- o efeito é exclusivamente sobre o inventário devolvido ao serviço.
-- A conexão legada (WHATSAPP_CONNECTION_ID) continua sendo restaurada
-- mesmo ausente do inventário (o runtime o trata como alvo próprio).
--
-- A assinatura continua sendo o SUPERCONJUNTO definido na 0018:
-- colunas novas (connection_id, auto_connect) + colunas antigas
-- preservadas (id, account_type), para que um runtime antigo em
-- execução continue funcionando se reiniciar após as migrações.
-- =====================================================================

drop function if exists public.list_baileys_connections();

create or replace function public.list_baileys_connections()
returns table (
  connection_id uuid,
  phone_number text,
  auto_connect boolean,
  connection_status public.whatsapp_connection_status,
  id uuid,
  account_type text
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
      wc.auto_connect,
      wc.connection_status,
      wc.id,
      wc.account_type::text
    from public.whatsapp_connections wc
    join public.sellers s
      on s.id = wc.seller_id
     and s.organization_id = wc.organization_id
    where s.active = true
    order by wc.created_at asc;
end;
$$;

revoke all on function public.list_baileys_connections() from public, anon, authenticated;
grant execute on function public.list_baileys_connections() to service_role;

notify pgrst, 'reload schema';
