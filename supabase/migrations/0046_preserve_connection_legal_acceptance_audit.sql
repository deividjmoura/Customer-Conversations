-- 0046_preserve_connection_legal_acceptance_audit.sql
-- Keep account-level acceptance uniqueness separate from connection-scoped
-- WhatsApp consent records. ON DELETE SET NULL must preserve every immutable
-- pairing acceptance, even when an account already has an unscoped legacy row.

begin;

drop index if exists public.legal_acceptances_account_doc_uidx;

create unique index legal_acceptances_account_doc_uidx
  on public.legal_acceptances (user_id, organization_id, document_type, document_version)
  where whatsapp_connection_id is null
    and document_type <> 'whatsapp_connection_consent';

create or replace function private.insert_validated_signup_consents(
  p_user_id uuid,
  p_organization_id uuid,
  p_terms_version text,
  p_privacy_version text,
  p_accepted_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.legal_acceptances (
    user_id, organization_id, document_type, document_version, acceptance_scope, metadata, accepted_at
  ) values (
    p_user_id, p_organization_id, 'terms_of_use', p_terms_version, 'account_signup',
    pg_catalog.jsonb_build_object('source', 'email_signup_confirmation'),
    p_accepted_at
  )
  on conflict (user_id, organization_id, document_type, document_version)
    where whatsapp_connection_id is null
      and document_type <> 'whatsapp_connection_consent'
  do nothing;

  insert into public.legal_acceptances (
    user_id, organization_id, document_type, document_version, acceptance_scope, metadata, accepted_at
  ) values (
    p_user_id, p_organization_id, 'privacy_policy', p_privacy_version, 'account_signup',
    pg_catalog.jsonb_build_object('source', 'email_signup_confirmation'),
    p_accepted_at
  )
  on conflict (user_id, organization_id, document_type, document_version)
    where whatsapp_connection_id is null
      and document_type <> 'whatsapp_connection_consent'
  do nothing;
end;
$function$;

revoke all on function private.insert_validated_signup_consents(uuid, uuid, text, text, timestamptz)
  from public, anon, authenticated, service_role;

create or replace function public.record_legal_acceptance(
  p_document_type text,
  p_document_version text,
  p_acceptance_scope text,
  p_whatsapp_connection_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_org_id uuid;
  v_role text;
  v_version text;
  v_deleting_at timestamptz;
  v_acceptance_id uuid;
  v_accepted_at timestamptz;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select p.organization_id, p.role
    into v_org_id, v_role
  from public.profiles p
  where p.id = v_uid;

  if v_org_id is null then
    raise exception 'profile_not_provisioned' using errcode = '42501';
  end if;

  if p_document_type is null
     or p_document_type not in ('terms_of_use', 'privacy_policy', 'whatsapp_connection_consent')
     or p_acceptance_scope is null
     or p_acceptance_scope not in ('account_signup', 'account_onboarding', 'whatsapp_pairing') then
    raise exception 'invalid_legal_acceptance' using errcode = '22023';
  end if;

  v_version := nullif(pg_catalog.btrim(coalesce(p_document_version, '')), '');
  if v_version is null
     or p_document_version <> v_version
     or not private.is_current_legal_document_version(p_document_type, v_version) then
    raise exception 'invalid_legal_document_version' using errcode = '22023';
  end if;

  if p_metadata is not null and pg_catalog.jsonb_typeof(p_metadata) <> 'object' then
    raise exception 'invalid_legal_acceptance' using errcode = '22023';
  end if;

  if p_document_type = 'whatsapp_connection_consent' then
    if v_role is distinct from 'admin' then
      raise exception 'admin_required' using errcode = '42501';
    end if;
    if p_acceptance_scope <> 'whatsapp_pairing' or p_whatsapp_connection_id is null then
      raise exception 'invalid_legal_acceptance' using errcode = '22023';
    end if;

    select wc.deletion_requested_at
      into v_deleting_at
    from public.whatsapp_connections wc
    where wc.id = p_whatsapp_connection_id
      and wc.organization_id = v_org_id;

    if not found then
      raise exception 'connection_not_found' using errcode = '42501';
    end if;

    if v_deleting_at is not null then
      raise exception 'connection_deleting' using errcode = '55000';
    end if;

    insert into public.legal_acceptances (
      user_id,
      organization_id,
      document_type,
      document_version,
      acceptance_scope,
      whatsapp_connection_id,
      metadata
    ) values (
      v_uid,
      v_org_id,
      p_document_type,
      v_version,
      p_acceptance_scope,
      p_whatsapp_connection_id,
      coalesce(p_metadata, '{}'::jsonb)
    )
    returning id, accepted_at into v_acceptance_id, v_accepted_at;
  else
    if p_whatsapp_connection_id is not null or p_acceptance_scope = 'whatsapp_pairing' then
      raise exception 'invalid_legal_acceptance' using errcode = '22023';
    end if;

    -- Preserva imutabilidade integral de aceites já gravados (sem sobrescrever metadata nem accepted_at).
    insert into public.legal_acceptances (
      user_id,
      organization_id,
      document_type,
      document_version,
      acceptance_scope,
      metadata
    ) values (
      v_uid,
      v_org_id,
      p_document_type,
      v_version,
      p_acceptance_scope,
      coalesce(p_metadata, '{}'::jsonb)
    )
    on conflict (user_id, organization_id, document_type, document_version)
      where whatsapp_connection_id is null
        and document_type <> 'whatsapp_connection_consent'
    do nothing
    returning id, accepted_at into v_acceptance_id, v_accepted_at;

    if v_acceptance_id is null then
      select la.id, la.accepted_at
        into v_acceptance_id, v_accepted_at
      from public.legal_acceptances la
      where la.user_id = v_uid
        and la.organization_id = v_org_id
        and la.document_type = p_document_type
        and la.document_version = v_version
        and la.whatsapp_connection_id is null;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'acceptance_id', v_acceptance_id,
    'document_type', p_document_type,
    'document_version', v_version,
    'accepted_at', v_accepted_at
  );
end;
$$;

revoke all on function public.record_legal_acceptance(text, text, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_legal_acceptance(text, text, text, uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
