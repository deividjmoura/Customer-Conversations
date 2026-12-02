-- =====================================================================
-- 0020_quick_replies.sql
-- Respostas rápidas por organização: CRUD habilitado por RLS, sem
-- exposição cruzada entre organizações.
-- =====================================================================

begin;

create table if not exists public.quick_replies (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  shortcut        text not null check (
                    length(btrim(shortcut)) between 1 and 40
                    and btrim(shortcut) ~ '^[A-Za-z0-9_.-]+$'
                  ),
  content         text not null check (length(btrim(content)) between 1 and 2000),
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists uq_quick_replies_org_shortcut
  on public.quick_replies (organization_id, lower(btrim(shortcut)));

create index if not exists idx_quick_replies_org
  on public.quick_replies (organization_id);

alter table public.quick_replies enable row level security;

drop policy if exists quick_replies_select on public.quick_replies;
create policy quick_replies_select on public.quick_replies
  for select using (organization_id = (select private.current_org_id()));

drop policy if exists quick_replies_insert on public.quick_replies;
create policy quick_replies_insert on public.quick_replies
  for insert with check (
    organization_id = (select private.current_org_id())
    and (created_by is null or created_by = (select auth.uid()))
  );

drop policy if exists quick_replies_update on public.quick_replies;
create policy quick_replies_update on public.quick_replies
  for update
  using (organization_id = (select private.current_org_id()))
  with check (organization_id = (select private.current_org_id()));

drop policy if exists quick_replies_delete on public.quick_replies;
create policy quick_replies_delete on public.quick_replies
  for delete using (organization_id = (select private.current_org_id()));

grant select, insert, update, delete on public.quick_replies to authenticated;
revoke all on public.quick_replies from anon;

commit;

notify pgrst, 'reload schema';
