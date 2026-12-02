-- =====================================================================
-- 0017_conversation_tags.sql
-- Etiquetas de conversa com isolamento por organização.
-- Leitura por qualquer membro da organização; escrita habilitada por
-- políticas RLS que verificam organização da etiqueta, da conversa e do
-- usuário. Nenhuma migração destrutiva.
-- =====================================================================

begin;

create table if not exists public.conversation_tags (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name            text not null check (length(btrim(name)) between 1 and 40),
  color           text not null default 'slate'
                  check (color in ('slate', 'brand', 'emerald', 'amber', 'rose', 'violet')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists uq_conversation_tags_org_name
  on public.conversation_tags (organization_id, lower(btrim(name)));

create index if not exists idx_conversation_tags_org
  on public.conversation_tags (organization_id);

create table if not exists public.conversation_tag_links (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  tag_id          uuid not null references public.conversation_tags (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (conversation_id, tag_id)
);

create index if not exists idx_conversation_tag_links_tag
  on public.conversation_tag_links (tag_id);

create index if not exists idx_conversation_tag_links_org
  on public.conversation_tag_links (organization_id);

alter table public.conversation_tags enable row level security;
alter table public.conversation_tag_links enable row level security;

drop policy if exists conversation_tags_select on public.conversation_tags;
create policy conversation_tags_select on public.conversation_tags
  for select using (organization_id = (select private.current_org_id()));

drop policy if exists conversation_tags_insert on public.conversation_tags;
create policy conversation_tags_insert on public.conversation_tags
  for insert with check (organization_id = (select private.current_org_id()));

drop policy if exists conversation_tags_update on public.conversation_tags;
create policy conversation_tags_update on public.conversation_tags
  for update
  using (organization_id = (select private.current_org_id()))
  with check (organization_id = (select private.current_org_id()));

drop policy if exists conversation_tags_delete on public.conversation_tags;
create policy conversation_tags_delete on public.conversation_tags
  for delete using (organization_id = (select private.current_org_id()));

drop policy if exists conversation_tag_links_select on public.conversation_tag_links;
create policy conversation_tag_links_select on public.conversation_tag_links
  for select using (organization_id = (select private.current_org_id()));

-- O vínculo só é aceito se conversa, etiqueta e usuário forem da mesma org.
drop policy if exists conversation_tag_links_insert on public.conversation_tag_links;
create policy conversation_tag_links_insert on public.conversation_tag_links
  for insert with check (
    organization_id = (select private.current_org_id())
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id
        and c.organization_id = (select private.current_org_id())
    )
    and exists (
      select 1 from public.conversation_tags t
      where t.id = tag_id
        and t.organization_id = (select private.current_org_id())
    )
  );

drop policy if exists conversation_tag_links_delete on public.conversation_tag_links;
create policy conversation_tag_links_delete on public.conversation_tag_links
  for delete using (organization_id = (select private.current_org_id()));

-- 0008 granted only SELECT by default; enable scoped writes explicitly.
grant select, insert, update, delete on public.conversation_tags to authenticated;
grant select, insert, delete on public.conversation_tag_links to authenticated;
revoke all on public.conversation_tags from anon;
revoke all on public.conversation_tag_links from anon;

commit;

notify pgrst, 'reload schema';
