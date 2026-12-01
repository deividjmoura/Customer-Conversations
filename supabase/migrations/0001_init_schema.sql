-- =====================================================================
-- 0001_init_schema.sql
-- Esquema inicial do módulo de visualização de conversas.
-- Organização multi-tenant, vendedores, conexões WhatsApp,
-- clientes, conversas e mensagens.
-- =====================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- Organizations (multi-tenant)
-- ---------------------------------------------------------------------
create table if not exists public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text unique not null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Profiles (liga auth.users à organização e define o papel)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name       text,
  role            text not null default 'admin' check (role in ('admin', 'member')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Sellers (vendedores)
-- ---------------------------------------------------------------------
create table if not exists public.sellers (
  id           uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name         text not null,
  email        text,
  phone        text,
  avatar_url   text,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_sellers_org on public.sellers (organization_id);

-- ---------------------------------------------------------------------
-- WhatsApp connections
-- ---------------------------------------------------------------------
do $$ begin
  create type whatsapp_account_type as enum ('personal', 'business');
exception when duplicate_object then null; end $$;

do $$ begin
  create type whatsapp_connection_status as enum ('connected', 'disconnected', 'pending', 'error');
exception when duplicate_object then null; end $$;

create table if not exists public.whatsapp_connections (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  seller_id         uuid not null references public.sellers (id) on delete cascade,
  phone_number      text not null,
  account_type      whatsapp_account_type not null default 'personal',
  connection_status whatsapp_connection_status not null default 'pending',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id, seller_id, phone_number)
);

create index if not exists idx_wc_org on public.whatsapp_connections (organization_id);
create index if not exists idx_wc_seller on public.whatsapp_connections (seller_id);

-- ---------------------------------------------------------------------
-- Customers (clientes)
-- ---------------------------------------------------------------------
create table if not exists public.customers (
  id            uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name          text not null,
  phone_number  text not null,
  avatar_url    text,
  created_at    timestamptz not null default now(),
  unique (organization_id, phone_number)
);

create index if not exists idx_customers_org on public.customers (organization_id);

-- ---------------------------------------------------------------------
-- Conversations (conversas)
-- ---------------------------------------------------------------------
do $$ begin
  create type conversation_status as enum ('open', 'pending', 'resolved', 'closed');
exception when duplicate_object then null; end $$;

create table if not exists public.conversations (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  customer_id           uuid not null references public.customers (id) on delete cascade,
  seller_id             uuid not null references public.sellers (id) on delete cascade,
  whatsapp_connection_id uuid not null references public.whatsapp_connections (id) on delete cascade,
  status                conversation_status not null default 'open',
  unread_count          integer not null default 0 check (unread_count >= 0),
  last_message_at       timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists idx_conversations_org_last
  on public.conversations (organization_id, last_message_at desc);
create index if not exists idx_conversations_customer on public.conversations (customer_id);
create index if not exists idx_conversations_seller on public.conversations (seller_id);

-- ---------------------------------------------------------------------
-- Messages (mensagens)
-- ---------------------------------------------------------------------
do $$ begin
  create type message_direction as enum ('inbound', 'outbound');
exception when duplicate_object then null; end $$;

do $$ begin
  create type message_type as enum ('text', 'image', 'audio', 'video', 'document');
exception when duplicate_object then null; end $$;

do $$ begin
  create type message_status as enum ('sent', 'delivered', 'read', 'failed');
exception when duplicate_object then null; end $$;

create table if not exists public.messages (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  conversation_id    uuid not null references public.conversations (id) on delete cascade,
  external_message_id text,
  direction          message_direction not null,
  message_type       message_type not null default 'text',
  content            text,
  media_url          text,
  media_mime_type    text,
  media_filename     text,
  media_size_bytes   bigint,
  status             message_status,
  sender_name        text,
  sent_at            timestamptz not null,
  created_at         timestamptz not null default now(),
  -- Restrição de unicidade para evitar mensagens duplicadas
  -- (o conector externo deve enviar um external_message_id estável).
  unique (conversation_id, external_message_id)
);

create index if not exists idx_messages_conversation_sent
  on public.messages (conversation_id, sent_at asc);
create index if not exists idx_messages_external
  on public.messages (conversation_id, external_message_id);

-- ---------------------------------------------------------------------
-- Admin conversation access log (auditoria de acessos)
-- ---------------------------------------------------------------------
create table if not exists public.admin_conversation_access (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  action           text not null default 'view',
  accessed_at      timestamptz not null default now(),
  metadata         jsonb default '{}'::jsonb
);

create index if not exists idx_access_log_user on public.admin_conversation_access (user_id, accessed_at desc);
create index if not exists idx_access_log_conv on public.admin_conversation_access (conversation_id, accessed_at desc);

-- ---------------------------------------------------------------------
-- View de resumo das conversas (segura / com RLS aplicada)
-- security_invoker = true garante que as políticas RLS das tabelas
-- base sejam aplicadas à função/usuário que consulta a view.
-- ---------------------------------------------------------------------
create or replace view public.conversation_summaries
with (security_invoker = true) as
select
  c.id,
  c.organization_id,
  c.status,
  c.unread_count,
  c.last_message_at,
  c.created_at,
  cust.name            as customer_name,
  cust.phone_number    as customer_phone,
  cust.avatar_url      as customer_avatar,
  s.id                 as seller_id,
  s.name               as seller_name,
  s.avatar_url         as seller_avatar,
  wc.phone_number      as connection_phone,
  wc.account_type      as connection_type,
  wc.connection_status as connection_status,
  (
    select count(*)::int
    from public.messages m
    where m.conversation_id = c.id
  ) as message_count,
  (
    select m.content
    from public.messages m
    where m.conversation_id = c.id
    order by m.sent_at desc
    limit 1
  ) as last_message_content,
  (
    select m.message_type
    from public.messages m
    where m.conversation_id = c.id
    order by m.sent_at desc
    limit 1
  ) as last_message_type
from public.conversations c
join public.customers cust on cust.id = c.customer_id
join public.sellers s on s.id = c.seller_id
join public.whatsapp_connections wc on wc.id = c.whatsapp_connection_id;
