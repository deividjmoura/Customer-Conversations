-- =====================================================================
-- 0040_email_auth_provisioning_and_consents.sql
-- Autenticação exclusivamente por e-mail, provisionamento pós-confirmação
-- condicionado a aceites jurídicos válidos, catálogo protegido de versões
-- oficiais de documentos, convites escopados por organização e rate limit
-- compartilhado e atômico no PostgreSQL exclusivo para service_role.
--
-- Garantias de segurança, aditividade e isolamento:
--   1. Aditiva e segura sobre o estado de produção (incluindo 0039 de purga):
--      não altera nem remove organizações, perfis, conexões ou conversas já
--      existentes.
--   2. Nenhum tenant (organizations) ou perfil (profiles) é criado antes
--      da confirmação efetiva do endereço de e-mail (email_confirmed_at) E
--      da comprovação válida dos aceites obrigatórios vigentes (Termos de Uso
--      e Política de Privacidade), inclusive em chamadas diretas ao Supabase
--      Auth ou fluxos de convite.
--   3. O primeiro usuário de uma nova organização recebe papel 'admin' e
--      fica registrado em organizations.owner_user_id.
--   4. Um usuário que já pertence a uma organização nunca cria organização
--      nem associação duplicada ao repetir cadastro/login ou acionar convite,
--      e não consegue alterar organization_id ou elevar o próprio role.
--   5. Convites são emitidos apenas por administradores do próprio tenant,
--      armazenam somente SHA-256 do token de uso único (token_hash jamais
--      exposto a clientes) e exigem simultaneamente token válido, não
--      expirado, não revogado, não utilizado, mesmo e-mail confirmado e
--      aceites jurídicos vigentes.
--   6. Rate limit de autenticação compartilhado entre instâncias em
--      private.auth_rate_limits usando chaves protegidas (HMAC-SHA256 em hex,
--      nunca e-mail ou IP em texto aberto, sem bucket global compartilhado
--      quando não há IP verificável) e RPC public.consume_auth_rate_limit
--      restrita exclusivamente a service_role.
--   7. Versões vigentes dos documentos jurídicos ficam mantidas em catálogo
--      protegido no schema private (private.legal_document_versions); novas
--      gravações rejeitam versões inexistentes, antigas ou adulteradas, e o
--      histórico em public.legal_acceptances permanece imutável (preservando
--      ON DELETE SET NULL na purga da migration 0039).
-- =====================================================================

begin;

-- 1. Proprietário inicial da organização (aditivo, sem reescrever dados legados ambíguos).
alter table public.organizations
  add column if not exists owner_user_id uuid references auth.users (id) on delete set null;

create index if not exists organizations_owner_user_id_idx
  on public.organizations (owner_user_id);

-- Preenche owner_user_id apenas onde existe exatamente um admin inequívoco.
update public.organizations o
set owner_user_id = single_admin.user_id
from (
  select p.organization_id, (array_agg(p.id order by p.created_at asc))[1] as user_id
  from public.profiles p
  where p.role = 'admin'
  group by p.organization_id
  having count(*) = 1
) as single_admin
where o.id = single_admin.organization_id
  and o.owner_user_id is null;

-- 2. Defesa em profundidade em profiles: impede qualquer mutação de id,
--    organization_id ou role por sessões de cliente (anon/authenticated).
create or replace function private.guard_profile_immutable_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(pg_catalog.current_setting('role', true), '') in ('anon', 'authenticated') then
    if new.id is distinct from old.id
       or new.organization_id is distinct from old.organization_id
       or new.role is distinct from old.role then
      raise exception 'profile_identity_immutable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_profile_immutable_identity() from public, anon, authenticated;

drop trigger if exists profiles_immutable_identity on public.profiles;
create trigger profiles_immutable_identity
  before update on public.profiles
  for each row execute function private.guard_profile_immutable_identity();

-- 3. Helper privado para verificar papel administrativo no tenant atual.
create or replace function private.is_current_org_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.organization_id = private.current_org_id()
      and p.role = 'admin'
  );
$$;

revoke all on function private.is_current_org_admin() from public, anon, authenticated;
grant execute on function private.is_current_org_admin() to authenticated;

-- 4. Convites de membros vinculados à organização correta.
create table if not exists public.organization_invitations (
  id              uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email           text not null,
  role            text not null default 'member' check (role in ('admin', 'member')),
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by      uuid not null references auth.users (id) on delete cascade,
  expires_at      timestamptz not null default (pg_catalog.now() + interval '7 days'),
  accepted_at     timestamptz,
  accepted_by     uuid references auth.users (id) on delete set null,
  revoked_at      timestamptz,
  created_at      timestamptz not null default pg_catalog.now(),
  constraint organization_invitations_email_format_chk
    check (email = pg_catalog.lower(pg_catalog.btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

create index if not exists organization_invitations_org_created_idx
  on public.organization_invitations (organization_id, created_at desc);

create index if not exists organization_invitations_invited_by_idx
  on public.organization_invitations (invited_by);

create index if not exists organization_invitations_accepted_by_idx
  on public.organization_invitations (accepted_by);

create unique index if not exists organization_invitations_active_org_email_uidx
  on public.organization_invitations (organization_id, email)
  where accepted_at is null and revoked_at is null;

alter table public.organization_invitations enable row level security;

-- Revoga o SELECT padrão herdado de alter default privileges (0008) para
-- impedir qualquer leitura da coluna sensível token_hash pelo cliente.
revoke all on table public.organization_invitations from public, anon, authenticated;
grant select (
  id,
  organization_id,
  email,
  role,
  invited_by,
  expires_at,
  accepted_at,
  accepted_by,
  revoked_at,
  created_at
) on table public.organization_invitations to authenticated;

drop policy if exists org_invitations_admin_select on public.organization_invitations;
create policy org_invitations_admin_select on public.organization_invitations
  for select to authenticated
  using (
    organization_id = (select private.current_org_id())
    and (select private.is_current_org_admin())
  );

-- 5. Catálogo protegido de versões oficiais vigentes dos documentos jurídicos
--    e trilha imutável de aceites legais (Termos, Privacidade, WhatsApp).
create table if not exists private.legal_document_versions (
  document_type text not null check (
    document_type in ('terms_of_use', 'privacy_policy', 'whatsapp_connection_consent')
  ),
  version       text not null check (
    version = pg_catalog.btrim(version)
    and pg_catalog.char_length(version) between 1 and 64
  ),
  is_current    boolean not null default false,
  published_at  timestamptz not null default pg_catalog.now(),
  retired_at    timestamptz,
  primary key (document_type, version),
  constraint legal_document_versions_retirement_chk check (
    (is_current = true and retired_at is null)
    or (is_current = false)
  )
);

create unique index if not exists legal_document_versions_one_current_uidx
  on private.legal_document_versions (document_type)
  where is_current = true;

revoke all on table private.legal_document_versions from public, anon, authenticated, service_role;

insert into private.legal_document_versions (document_type, version, is_current, retired_at)
values
  ('terms_of_use', '0.2-draft', true, null),
  ('privacy_policy', '0.2-draft', true, null),
  ('whatsapp_connection_consent', '0.2-draft', true, null)
on conflict (document_type, version) do update
  set is_current = excluded.is_current,
      retired_at = null;

create or replace function private.is_current_legal_document_version(
  p_document_type text,
  p_version text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.legal_document_versions v
    where v.document_type = p_document_type
      and v.version = p_version
      and v.is_current = true
  );
$$;

revoke all on function private.is_current_legal_document_version(text, text)
  from public, anon, authenticated, service_role;

create table if not exists public.legal_acceptances (
  id                     uuid primary key default pg_catalog.gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade,
  organization_id        uuid not null references public.organizations (id) on delete cascade,
  document_type          text not null check (
    document_type in ('terms_of_use', 'privacy_policy', 'whatsapp_connection_consent')
  ),
  document_version       text not null check (pg_catalog.char_length(pg_catalog.btrim(document_version)) between 1 and 64),
  acceptance_scope       text not null check (
    acceptance_scope in ('account_signup', 'account_onboarding', 'whatsapp_pairing')
  ),
  whatsapp_connection_id uuid references public.whatsapp_connections (id) on delete set null,
  metadata               jsonb not null default '{}'::jsonb,
  accepted_at            timestamptz not null default pg_catalog.now(),
  constraint legal_acceptances_connection_scope_chk check (
    (document_type = 'whatsapp_connection_consent' and acceptance_scope = 'whatsapp_pairing')
    or (document_type in ('terms_of_use', 'privacy_policy') and whatsapp_connection_id is null)
  )
);

create index if not exists legal_acceptances_organization_id_idx
  on public.legal_acceptances (organization_id, accepted_at desc);

create index if not exists legal_acceptances_user_id_idx
  on public.legal_acceptances (user_id, accepted_at desc);

create index if not exists legal_acceptances_whatsapp_connection_id_idx
  on public.legal_acceptances (whatsapp_connection_id);

-- Evita duplicação de aceite da mesma versão de documento de conta para o mesmo usuário/organização.
create unique index if not exists legal_acceptances_account_doc_uidx
  on public.legal_acceptances (user_id, organization_id, document_type, document_version)
  where whatsapp_connection_id is null;

alter table public.legal_acceptances enable row level security;

revoke all on table public.legal_acceptances from public, anon, authenticated, service_role;
grant select on table public.legal_acceptances to authenticated;

-- Impede qualquer alteração em registros históricos de aceite (permitindo
-- unicamente o ON DELETE SET NULL automático de whatsapp_connection_id quando
-- uma conexão WhatsApp é purgada pela migration 0039).
create or replace function private.guard_legal_acceptances_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.organization_id is distinct from old.organization_id
     or new.document_type is distinct from old.document_type
     or new.document_version is distinct from old.document_version
     or new.acceptance_scope is distinct from old.acceptance_scope
     or new.metadata is distinct from old.metadata
     or new.accepted_at is distinct from old.accepted_at
     or (new.whatsapp_connection_id is distinct from old.whatsapp_connection_id and new.whatsapp_connection_id is not null) then
    raise exception 'legal_acceptance_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_legal_acceptances_immutable()
  from public, anon, authenticated, service_role;

drop trigger if exists legal_acceptances_immutable on public.legal_acceptances;
create trigger legal_acceptances_immutable
  before update on public.legal_acceptances
  for each row execute function private.guard_legal_acceptances_immutable();

drop policy if exists legal_acceptances_select on public.legal_acceptances;
create policy legal_acceptances_select on public.legal_acceptances
  for select to authenticated
  using (
    organization_id = (select private.current_org_id())
    and (
      user_id = (select auth.uid())
      or (select private.is_current_org_admin())
    )
  );

-- 6. Rate limit compartilhado e persistente no schema privado (zero PII em texto aberto,
--    sem bucket global compartilhado e executável exclusivamente por service_role).
create table if not exists private.auth_rate_limits (
  bucket_key        text primary key check (bucket_key ~ '^(email|ip):[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count     integer not null check (request_count >= 1),
  last_request_at   timestamptz not null,
  expires_at        timestamptz not null
);

create index if not exists auth_rate_limits_expires_at_idx
  on private.auth_rate_limits (expires_at);

revoke all on table private.auth_rate_limits from public, anon, authenticated, service_role;

create or replace function public.consume_auth_rate_limit(
  p_email_key text,
  p_ip_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_email_cooldown_sec constant integer := 60;
  v_email_window_sec constant integer := 900;
  v_email_max_req constant integer := 5;
  v_ip_window_sec constant integer := 900;
  v_ip_max_req constant integer := 12;
  v_email_row private.auth_rate_limits%rowtype;
  v_ip_row private.auth_rate_limits%rowtype;
  v_has_email boolean := false;
  v_has_ip boolean := false;
  v_elapsed_sec numeric;
  v_retry_sec integer;
  v_live_buckets integer;
begin
  if coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_email_key is null or p_email_key !~ '^email:[0-9a-f]{64}$' then
    raise exception 'invalid_rate_limit_key' using errcode = '22023';
  end if;

  if p_ip_key is not null and p_ip_key !~ '^ip:[0-9a-f]{64}$' then
    raise exception 'invalid_rate_limit_key' using errcode = '22023';
  end if;

  -- Ordem determinística (email:* antes de ip:*) elimina qualquer possibilidade
  -- de deadlock e serializa chamadas concorrentes entre múltiplas instâncias,
  -- inclusive quando o registro ainda não existe na tabela.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('cc_auth_rl_v1'),
    pg_catalog.hashtext(p_email_key)
  );
  if p_ip_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('cc_auth_rl_v1'),
      pg_catalog.hashtext(p_ip_key)
    );
  end if;

  -- Limpeza oportunista limitada de janelas vencidas.
  delete from private.auth_rate_limits r
  where r.ctid in (
    select s.ctid
    from private.auth_rate_limits s
    where s.expires_at <= v_now
    limit 128
  );

  -- Avalia janela e cooldown por e-mail antes de incrementar contadores.
  select * into v_email_row
  from private.auth_rate_limits r
  where r.bucket_key = p_email_key
  for update;

  if found and v_email_row.expires_at > v_now then
    v_has_email := true;
    v_elapsed_sec := extract(epoch from (v_now - v_email_row.last_request_at));
    if v_elapsed_sec < v_email_cooldown_sec then
      v_retry_sec := greatest(
        1,
        pg_catalog.ceil(v_email_cooldown_sec - v_elapsed_sec)::integer
      );
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'email_cooldown',
        'retry_after_seconds', v_retry_sec
      );
    end if;

    if v_email_row.request_count >= v_email_max_req then
      v_retry_sec := greatest(
        1,
        pg_catalog.ceil(extract(epoch from (v_email_row.expires_at - v_now)))::integer
      );
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'email_window',
        'retry_after_seconds', v_retry_sec
      );
    end if;
  end if;

  -- Avalia janela por IP somente quando um IP confiável foi resolvido.
  if p_ip_key is not null then
    select * into v_ip_row
    from private.auth_rate_limits r
    where r.bucket_key = p_ip_key
    for update;

    if found and v_ip_row.expires_at > v_now then
      v_has_ip := true;
      if v_ip_row.request_count >= v_ip_max_req then
        v_retry_sec := greatest(
          1,
          pg_catalog.ceil(extract(epoch from (v_ip_row.expires_at - v_now)))::integer
        );
        return pg_catalog.jsonb_build_object(
          'allowed', false,
          'reason', 'ip_window',
          'retry_after_seconds', v_retry_sec
        );
      end if;
    end if;
  end if;

  -- Proteção contra exaustão de armazenamento caso novos buckets sejam abertos em rajada.
  if not v_has_email or (p_ip_key is not null and not v_has_ip) then
    select count(*)::integer into v_live_buckets
    from (
      select 1
      from private.auth_rate_limits r
      where r.expires_at > v_now
      limit 50001
    ) active_rows;

    if v_live_buckets > 50000 then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'ip_window',
        'retry_after_seconds', v_email_cooldown_sec
      );
    end if;
  end if;

  -- Gravação atômica do contador por e-mail e (quando aplicável) por IP confiável.
  if v_has_email then
    update private.auth_rate_limits
      set request_count = v_email_row.request_count + 1,
          last_request_at = v_now
    where bucket_key = p_email_key;
  else
    insert into private.auth_rate_limits (
      bucket_key, window_started_at, request_count, last_request_at, expires_at
    ) values (
      p_email_key,
      v_now,
      1,
      v_now,
      v_now + pg_catalog.make_interval(secs => v_email_window_sec)
    )
    on conflict (bucket_key) do update
      set window_started_at = excluded.window_started_at,
          request_count = 1,
          last_request_at = excluded.last_request_at,
          expires_at = excluded.expires_at;
  end if;

  if p_ip_key is not null then
    if v_has_ip then
      update private.auth_rate_limits
        set request_count = v_ip_row.request_count + 1,
            last_request_at = v_now
      where bucket_key = p_ip_key;
    else
      insert into private.auth_rate_limits (
        bucket_key, window_started_at, request_count, last_request_at, expires_at
      ) values (
        p_ip_key,
        v_now,
        1,
        v_now,
        v_now + pg_catalog.make_interval(secs => v_ip_window_sec)
      )
      on conflict (bucket_key) do update
        set window_started_at = excluded.window_started_at,
            request_count = 1,
            last_request_at = excluded.last_request_at,
            expires_at = excluded.expires_at;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'reason', null,
    'retry_after_seconds', v_email_cooldown_sec
  );
end;
$$;

revoke all on function public.consume_auth_rate_limit(text, text) from public, anon, authenticated;
grant execute on function public.consume_auth_rate_limit(text, text) to service_role;

-- 7. Validação estrita dos aceites obrigatórios de cadastro e provisionamento pós-confirmação.
create or replace function private.extract_validated_signup_consents(
  p_raw_meta jsonb
)
returns table (
  ok              boolean,
  error_code      text,
  terms_version   text,
  privacy_version text,
  accepted_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_terms text;
  v_privacy text;
  v_accepted_raw text;
  v_accepted_ts timestamptz;
begin
  if p_raw_meta is null or pg_catalog.jsonb_typeof(p_raw_meta) <> 'object' then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  -- Exige confirmação booleana explícita (rejeita strings, números, false ou campos ausentes).
  if pg_catalog.jsonb_typeof(p_raw_meta -> 'accepted_terms') is distinct from 'boolean'
     or (p_raw_meta -> 'accepted_terms') <> 'true'::jsonb
     or pg_catalog.jsonb_typeof(p_raw_meta -> 'accepted_privacy') is distinct from 'boolean'
     or (p_raw_meta -> 'accepted_privacy') <> 'true'::jsonb then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if pg_catalog.jsonb_typeof(p_raw_meta -> 'legal_terms_version') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_raw_meta -> 'legal_privacy_version') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_raw_meta -> 'legal_accepted_at') is distinct from 'string' then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  v_terms := nullif(pg_catalog.btrim(p_raw_meta ->> 'legal_terms_version'), '');
  v_privacy := nullif(pg_catalog.btrim(p_raw_meta ->> 'legal_privacy_version'), '');
  v_accepted_raw := nullif(pg_catalog.btrim(p_raw_meta ->> 'legal_accepted_at'), '');

  if v_terms is null or v_privacy is null or v_accepted_raw is null then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  -- Valida tipos e versões oficiais vigentes no catálogo protegido do banco.
  if not private.is_current_legal_document_version('terms_of_use', v_terms)
     or not private.is_current_legal_document_version('privacy_policy', v_privacy) then
    return query select false, 'invalid_legal_document_version'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  begin
    v_accepted_ts := v_accepted_raw::timestamptz;
  exception when others then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end;

  if v_accepted_ts > pg_catalog.now() + interval '5 minutes'
     or v_accepted_ts < timestamptz '2025-01-01 00:00:00+00' then
    return query select false, 'legal_consent_required'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  return query select true, null::text, v_terms, v_privacy, v_accepted_ts;
end;
$$;

revoke all on function private.extract_validated_signup_consents(jsonb)
  from public, anon, authenticated, service_role;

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
as $$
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
  do nothing;
end;
$$;

revoke all on function private.insert_validated_signup_consents(uuid, uuid, text, text, timestamptz)
  from public, anon, authenticated, service_role;

create or replace function private.provision_confirmed_user(
  p_user_id uuid,
  p_full_name text default null,
  p_organization_name text default null,
  p_invite_token text default null,
  p_strict boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_email text;
  v_confirmed_raw text;
  v_meta jsonb;
  v_existing_org uuid;
  v_existing_role text;
  v_explicit_token text;
  v_meta_token text;
  v_meta_token_hash text;
  v_token_hash text;
  v_consent_ok boolean;
  v_consent_err text;
  v_terms_version text;
  v_privacy_version text;
  v_accepted_at timestamptz;
  v_invite public.organization_invitations%rowtype;
  v_display_name text;
  v_org_name text;
  v_org_slug text;
  v_new_org_id uuid;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Serializa o provisionamento por usuário para impedir corrida entre
  -- trigger e chamadas concorrentes de callback/RPC.
  select
    u.email,
    pg_catalog.to_jsonb(u) ->> 'email_confirmed_at',
    coalesce(u.raw_user_meta_data, '{}'::jsonb)
  into v_user_email, v_confirmed_raw, v_meta
  from auth.users u
  where u.id = p_user_id
  for update;

  if not found then
    raise exception 'user_not_found' using errcode = '42501';
  end if;

  -- Regra crítica: nunca criar organização ou perfil antes da confirmação do e-mail.
  if v_confirmed_raw is null or pg_catalog.btrim(v_confirmed_raw) = '' then
    if p_strict then
      raise exception 'email_not_confirmed' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object(
      'provisioned', false,
      'reason', 'email_not_confirmed'
    );
  end if;

  v_explicit_token := nullif(pg_catalog.btrim(coalesce(p_invite_token, '')), '');
  v_meta_token_hash := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(v_meta ->> 'invite_token_hash', ''))), '');
  v_meta_token := nullif(pg_catalog.btrim(coalesce(v_meta ->> 'invite_token', '')), '');

  if v_explicit_token is not null then
    v_token_hash := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_explicit_token, 'UTF8')),
      'hex'
    );
  elsif v_meta_token_hash is not null and v_meta_token_hash ~ '^[0-9a-f]{64}$' then
    v_token_hash := v_meta_token_hash;
  elsif v_meta_token is not null then
    v_token_hash := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_meta_token, 'UTF8')),
      'hex'
    );
  else
    v_token_hash := null;
  end if;

  -- Se o usuário já pertence a uma organização, nunca cria organização nem vínculo duplicado,
  -- nem eleva o papel do usuário.
  select p.organization_id, p.role
    into v_existing_org, v_existing_role
  from public.profiles p
  where p.id = p_user_id;

  if found then
    if v_explicit_token is not null then
      select * into v_invite
      from public.organization_invitations i
      where i.token_hash = v_token_hash;

      -- Permite apenas repetição idempotente do próprio convite já aceito por este usuário
      -- na mesma organização; qualquer tentativa em outro tenant ou convite alheio falha fechado.
      if not found
         or v_invite.organization_id <> v_existing_org
         or v_invite.accepted_by is distinct from p_user_id then
        raise exception 'user_already_in_organization' using errcode = '23505';
      end if;
    end if;

    select c.ok, c.error_code, c.terms_version, c.privacy_version, c.accepted_at
      into v_consent_ok, v_consent_err, v_terms_version, v_privacy_version, v_accepted_at
    from private.extract_validated_signup_consents(v_meta) c;

    if v_consent_ok then
      perform private.insert_validated_signup_consents(
        p_user_id,
        v_existing_org,
        v_terms_version,
        v_privacy_version,
        v_accepted_at
      );
    end if;

    return pg_catalog.jsonb_build_object(
      'provisioned', true,
      'organization_id', v_existing_org,
      'role', v_existing_role,
      'created_organization', false,
      'joined_via_invite', false
    );
  end if;

  -- Regra obrigatória para qualquer conta nova (cadastro próprio OU convite):
  -- exige evidência válida dos aceites dos Termos de Uso e da Política de
  -- Privacidade nas versões oficiais vigentes ANTES de criar organização,
  -- perfil ou consumir convite.
  select c.ok, c.error_code, c.terms_version, c.privacy_version, c.accepted_at
    into v_consent_ok, v_consent_err, v_terms_version, v_privacy_version, v_accepted_at
  from private.extract_validated_signup_consents(v_meta) c;

  if not coalesce(v_consent_ok, false) then
    if p_strict then
      if v_consent_err = 'invalid_legal_document_version' then
        raise exception 'invalid_legal_document_version' using errcode = '22023';
      end if;
      raise exception 'legal_consent_required' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object(
      'provisioned', false,
      'reason', coalesce(v_consent_err, 'legal_consent_required')
    );
  end if;

  v_display_name := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_full_name, '')), ''),
      nullif(pg_catalog.btrim(coalesce(v_meta ->> 'full_name', '')), ''),
      nullif(pg_catalog.split_part(coalesce(v_user_email, ''), '@', 1), ''),
      'Administrador'
    ),
    120
  );

  -- Fluxo de convite: exige token válido, não expirado, não revogado, não utilizado,
  -- pertencente exatamente ao mesmo endereço de e-mail autenticado E aceites legais válidos.
  if v_token_hash is not null then
    select *
      into v_invite
    from public.organization_invitations i
    where i.token_hash = v_token_hash
      and i.accepted_at is null
      and i.revoked_at is null
      and i.expires_at > pg_catalog.now()
      and i.email = pg_catalog.lower(pg_catalog.btrim(coalesce(v_user_email, '')))
    for update;

    if not found then
      if p_strict then
        raise exception 'invalid_or_expired_invitation' using errcode = '42501';
      end if;
      return pg_catalog.jsonb_build_object(
        'provisioned', false,
        'reason', 'invalid_or_expired_invitation'
      );
    end if;

    insert into public.profiles (id, organization_id, full_name, role)
    values (p_user_id, v_invite.organization_id, v_display_name, v_invite.role);

    update public.organization_invitations
      set accepted_at = pg_catalog.now(),
          accepted_by = p_user_id
    where id = v_invite.id;

    perform private.insert_validated_signup_consents(
      p_user_id,
      v_invite.organization_id,
      v_terms_version,
      v_privacy_version,
      v_accepted_at
    );

    if v_meta ? 'invite_token' or v_meta ? 'invite_token_hash' then
      update auth.users
        set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'invite_token' - 'invite_token_hash'
      where id = p_user_id;
    end if;

    return pg_catalog.jsonb_build_object(
      'provisioned', true,
      'organization_id', v_invite.organization_id,
      'role', v_invite.role,
      'created_organization', false,
      'joined_via_invite', true
    );
  end if;

  -- Novo cadastro próprio: cria organização exclusiva e define o primeiro usuário como admin/owner.
  v_org_name := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_organization_name, '')), ''),
      nullif(pg_catalog.btrim(coalesce(v_meta ->> 'organization_name', '')), ''),
      'Organização de ' || v_display_name
    ),
    120
  );
  v_org_slug := 'org-' || pg_catalog.replace(p_user_id::text, '-', '');

  insert into public.organizations (name, slug, owner_user_id)
  values (v_org_name, v_org_slug, p_user_id)
  on conflict (slug) do update
    set slug = public.organizations.slug
  returning id into v_new_org_id;

  -- Garante que um slug pré-existente nunca associe outro usuário a uma organização alheia.
  if exists (
    select 1
    from public.organizations o
    where o.id = v_new_org_id
      and o.owner_user_id is distinct from p_user_id
  ) then
    v_org_slug := 'org-' || pg_catalog.replace(p_user_id::text, '-', '') || '-' || pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8);
    insert into public.organizations (name, slug, owner_user_id)
    values (v_org_name, v_org_slug, p_user_id)
    returning id into v_new_org_id;
  end if;

  insert into public.profiles (id, organization_id, full_name, role)
  values (p_user_id, v_new_org_id, v_display_name, 'admin')
  on conflict (id) do nothing;

  perform private.insert_validated_signup_consents(
    p_user_id,
    v_new_org_id,
    v_terms_version,
    v_privacy_version,
    v_accepted_at
  );

  return pg_catalog.jsonb_build_object(
    'provisioned', true,
    'organization_id', v_new_org_id,
    'role', 'admin',
    'created_organization', true,
    'joined_via_invite', false
  );
end;
$$;

revoke all on function private.provision_confirmed_user(uuid, text, text, text, boolean)
  from public, anon, authenticated, service_role;

-- 8. Trigger em auth.users: só provisiona quando email_confirmed_at está preenchido
--    e todos os aceites obrigatórios vigentes estão comprovados.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_confirmed_raw text;
begin
  v_confirmed_raw := pg_catalog.to_jsonb(new) ->> 'email_confirmed_at';
  if v_confirmed_raw is null or pg_catalog.btrim(v_confirmed_raw) = '' then
    return new;
  end if;

  perform private.provision_confirmed_user(new.id, null, null, null, false);
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.handle_new_user();

-- 9. RPC autenticada para finalizar/confirmar provisionamento no servidor (idempotente).
create or replace function public.provision_authenticated_account(
  p_full_name text default null,
  p_organization_name text default null,
  p_invite_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  return private.provision_confirmed_user(
    v_uid,
    p_full_name,
    p_organization_name,
    p_invite_token,
    true
  );
end;
$$;

revoke all on function public.provision_authenticated_account(text, text, text)
  from public, anon, authenticated;
grant execute on function public.provision_authenticated_account(text, text, text) to authenticated;

-- 10. RPCs administrativas para emitir e revogar convites da própria organização.
create or replace function public.create_organization_invitation(
  p_email text,
  p_role text default 'member'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_org_id uuid;
  v_user_role text;
  v_email text;
  v_raw_token text;
  v_token_hash text;
  v_inv_id uuid;
  v_expires_at timestamptz;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select p.organization_id, p.role
    into v_org_id, v_user_role
  from public.profiles p
  where p.id = v_uid;

  if v_org_id is null or v_user_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  if v_email = '' or pg_catalog.char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_invitation_email' using errcode = '22023';
  end if;

  if p_role is null or p_role not in ('admin', 'member') then
    raise exception 'invalid_invitation_role' using errcode = '22023';
  end if;

  -- Impede convite redundante para usuário que já é membro desta organização.
  if exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.organization_id = v_org_id
      and pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = v_email
  ) then
    raise exception 'member_already_in_organization' using errcode = '23505';
  end if;

  -- Revoga convite pendente anterior do mesmo e-mail na mesma organização antes de emitir novo token.
  update public.organization_invitations
    set revoked_at = pg_catalog.now()
  where organization_id = v_org_id
    and email = v_email
    and accepted_at is null
    and revoked_at is null;

  v_raw_token := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '')
                 || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  v_token_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_raw_token, 'UTF8')),
    'hex'
  );
  v_expires_at := pg_catalog.now() + interval '7 days';

  insert into public.organization_invitations (
    organization_id, email, role, token_hash, invited_by, expires_at
  ) values (
    v_org_id, v_email, p_role, v_token_hash, v_uid, v_expires_at
  )
  returning id into v_inv_id;

  return pg_catalog.jsonb_build_object(
    'invitation_id', v_inv_id,
    'organization_id', v_org_id,
    'email', v_email,
    'role', p_role,
    'expires_at', v_expires_at,
    'invite_token', v_raw_token
  );
end;
$$;

revoke all on function public.create_organization_invitation(text, text)
  from public, anon, authenticated;
grant execute on function public.create_organization_invitation(text, text) to authenticated;

create or replace function public.revoke_organization_invitation(
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_org_id uuid;
  v_user_role text;
  v_revoked_id uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_invitation_id is null then
    raise exception 'invalid_invitation_id' using errcode = '22023';
  end if;

  select p.organization_id, p.role
    into v_org_id, v_user_role
  from public.profiles p
  where p.id = v_uid;

  if v_org_id is null or v_user_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  update public.organization_invitations
    set revoked_at = coalesce(revoked_at, pg_catalog.now())
  where id = p_invitation_id
    and organization_id = v_org_id
    and accepted_at is null
  returning id into v_revoked_id;

  if not found then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;

  return pg_catalog.jsonb_build_object(
    'invitation_id', v_revoked_id,
    'revoked', true
  );
end;
$$;

revoke all on function public.revoke_organization_invitation(uuid)
  from public, anon, authenticated;
grant execute on function public.revoke_organization_invitation(uuid) to authenticated;

-- 11. RPC autenticada para registrar aceites legais explícitos (Termos, Privacidade e Conexão WhatsApp),
--     validando estritamente a versão oficial vigente em private.legal_document_versions.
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
