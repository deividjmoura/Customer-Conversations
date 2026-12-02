-- =====================================================================
-- 0002_rls_policies.sql
-- Row Level Security: todo o acesso é delimitado pela organização
-- do usuário autenticado (multi-tenant).
-- =====================================================================

-- Habilita RLS em todas as tabelas e na view.
alter table public.organizations             enable row level security;
alter table public.profiles                  enable row level security;
alter table public.sellers                   enable row level security;
alter table public.whatsapp_connections      enable row level security;
alter table public.customers                 enable row level security;
alter table public.conversations             enable row level security;
alter table public.messages                  enable row level security;
alter table public.admin_conversation_access enable row level security;

-- Função estável que retorna a organização do usuário logado.
-- security definer + search_path fixo para evitar escalonamento de privilégio.
create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id
  from public.profiles
  where id = auth.uid();
$$;

-- Retorna true se o usuário é administrador da organização informada.
create or replace function public.is_org_admin(org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.organization_id = org
      and p.role = 'admin'
  );
$$;

-- -------------------- organizations --------------------
drop policy if exists orgs_select on public.organizations;
create policy orgs_select on public.organizations
  for select using (id = public.current_org_id());

-- -------------------- profiles -------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select using (organization_id = public.current_org_id());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());

-- -------------------- sellers --------------------------
drop policy if exists sellers_select on public.sellers;
create policy sellers_select on public.sellers
  for select using (organization_id = public.current_org_id());

drop policy if exists sellers_admin_write on public.sellers;
create policy sellers_admin_write on public.sellers
  for all
  using (public.is_org_admin(organization_id))
  with check (organization_id = public.current_org_id());

-- -------------------- whatsapp_connections -------------
drop policy if exists wc_select on public.whatsapp_connections;
create policy wc_select on public.whatsapp_connections
  for select using (organization_id = public.current_org_id());

drop policy if exists wc_admin_write on public.whatsapp_connections;
create policy wc_admin_write on public.whatsapp_connections
  for all
  using (public.is_org_admin(organization_id))
  with check (organization_id = public.current_org_id());

-- -------------------- customers ------------------------
drop policy if exists customers_select on public.customers;
create policy customers_select on public.customers
  for select using (organization_id = public.current_org_id());

drop policy if exists customers_admin_write on public.customers;
create policy customers_admin_write on public.customers
  for all
  using (public.is_org_admin(organization_id))
  with check (organization_id = public.current_org_id());

-- -------------------- conversations --------------------
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations
  for select using (organization_id = public.current_org_id());

drop policy if exists conversations_admin_write on public.conversations;
create policy conversations_admin_write on public.conversations
  for all
  using (public.is_org_admin(organization_id))
  with check (organization_id = public.current_org_id());

-- -------------------- messages -------------------------
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
  for select using (organization_id = public.current_org_id());

drop policy if exists messages_admin_write on public.messages;
create policy messages_admin_write on public.messages
  for all
  using (public.is_org_admin(organization_id))
  with check (organization_id = public.current_org_id());

-- -------------------- admin_conversation_access ---------
drop policy if exists access_log_select on public.admin_conversation_access;
create policy access_log_select on public.admin_conversation_access
  for select using (organization_id = public.current_org_id());

drop policy if exists access_log_insert on public.admin_conversation_access;
create policy access_log_insert on public.admin_conversation_access
  for insert with check (organization_id = public.current_org_id());

-- =====================================================================
-- Trigger: cria automaticamente o perfil do usuário ao se cadastrar.
-- O novo usuário é associado à PRIMEIRA organização existente
-- (ou a uma organização padrão criada sob demanda) como administrador.
-- Em um fluxo multi-tenant real, substitua esta lógica por um
-- convite/convite por organização.
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  default_org uuid;
begin
  select id into default_org from public.organizations order by created_at asc limit 1;

  if default_org is null then
    insert into public.organizations (name, slug)
    values ('Minha Organização', 'minha-organizacao')
    returning id into default_org;
  end if;

  insert into public.profiles (id, organization_id, full_name, role)
  values (
    new.id,
    default_org,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    'admin'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
