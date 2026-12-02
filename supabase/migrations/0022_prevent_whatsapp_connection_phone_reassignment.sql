-- =====================================================================
-- 0022_prevent_whatsapp_connection_phone_reassignment.sql
-- Endurece register_whatsapp_connection para a arquitetura multi-contas:
--   * valida autenticação e papel de administrador na organização;
--   * valida p_account_type explicitamente (NULL é rejeitado, além dos
--     valores permitidos);
--   * rejeita connection ID associado a outra organização;
--   * rejeita telefone já registrado em QUALQUER outra conexão (inclusive
--     de outra organização) — evita sequestro/colisão de números;
--   * impede reassociação indevida de telefone: um registro existente não
--     tem mais o phone_number reescrito (comportamento da 0013 removido).
--     Para "trocar o número" o caminho correto é resolver/criar a conexão
--     pelo telefone (ensure_whatsapp_connection, migration 0018).
--   * reuso idempotente: mesmo ID + mesmo telefone apenas atualiza o tipo de
--     conta e reabilita o pareamento, preservando o vendedor e a sessão.
--
-- Recria (renumerada de 0020 para 0022) a migration local do ambiente de
-- estabilização que não foi publicada em nenhuma branch remota.
-- Nenhuma instrução aqui apaga dados, credenciais ou mensagens.
-- =====================================================================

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
  v_existing_phone text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- NULL precisa ser rejeitado explicitamente: `null not in (...)` é NULL
  -- e um `if` com NULL é falso, o que deixaria passar sem esta checagem.
  if p_account_type is null
     or p_account_type not in ('personal', 'business') then
    raise exception 'invalid_account_type' using errcode = '22023';
  end if;

  if p_connection_id is null
     or p_phone_number is null
     or p_phone_number !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_connection_details' using errcode = '22023';
  end if;

  select p.organization_id, p.full_name, p.role
    into v_org_id, v_user_name, v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_org_id is null or v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  select wc.organization_id, wc.phone_number, wc.seller_id
    into v_existing_org, v_existing_phone, v_seller_id
  from public.whatsapp_connections wc
  where wc.id = p_connection_id
  for update;

  if found then
    -- O registro existe: só é reutilizável pela MESMA organização e com o
    -- MESMO telefone. Nunca reescrever o telefone de uma conexão (isso
    -- desacopla a sessão pareada do número e permite reassociação indevida).
    if v_existing_org <> v_org_id then
      raise exception 'connection_id_conflict' using errcode = '23505';
    end if;
    if v_existing_phone <> p_phone_number then
      raise exception 'phone_reassignment_not_allowed' using errcode = '23505';
    end if;

    update public.whatsapp_connections
      set account_type = p_account_type::public.whatsapp_account_type,
          auto_connect = true,
          disconnected_at = null,
          connection_status = case
            when connection_status = 'connected' then connection_status
            else 'pending'::public.whatsapp_connection_status
          end,
          updated_at = now()
    where id = p_connection_id;

    return jsonb_build_object(
      'connection_id', p_connection_id,
      'seller_id', v_seller_id,
      'created', false
    );
  end if;

  -- Telefone já registrado em outra conexão (de qualquer organização) é
  -- rejeitado: um número pertence a uma única conexão no deployment.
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
    id, organization_id, seller_id, phone_number, account_type, connection_status, auto_connect
  ) values (
    p_connection_id, v_org_id, v_seller_id, p_phone_number,
    p_account_type::public.whatsapp_account_type, 'pending', true
  );

  return jsonb_build_object(
    'connection_id', p_connection_id,
    'seller_id', v_seller_id,
    'created', true
  );
end;
$$;

revoke all on function public.register_whatsapp_connection(uuid, text, text) from public, anon;
grant execute on function public.register_whatsapp_connection(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
