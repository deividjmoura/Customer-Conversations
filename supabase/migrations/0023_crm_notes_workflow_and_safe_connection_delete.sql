-- CRM notes, conversation workflow actions and safe removal of unused WhatsApp registrations.
-- Additive only. This migration is not applied automatically.

begin;
create table if not exists public.customer_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete restrict,
  content text not null check (length(btrim(content)) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_customer_notes_customer_created
  on public.customer_notes (organization_id, customer_id, created_at desc);
alter table public.customer_notes enable row level security;
drop policy if exists customer_notes_select on public.customer_notes;
create policy customer_notes_select on public.customer_notes
  for select using (organization_id = (select private.current_org_id()));
grant select on public.customer_notes to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.customer_notes from anon, authenticated;
commit;

create or replace function public.update_conversation_workflow(
  p_conversation_id uuid, p_status text default null, p_mark_unread boolean default false
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_row public.conversations%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_status is not null and p_status not in ('open','pending','resolved','closed') then
    raise exception 'invalid_conversation_status' using errcode = '22023';
  end if;
  if p_status is null and not coalesce(p_mark_unread,false) then
    raise exception 'empty_workflow_update' using errcode = '22023';
  end if;
  select c.* into v_row from public.conversations c
    where c.id=p_conversation_id and c.organization_id=private.current_org_id() for update;
  if not found then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;
  update public.conversations
    set status=coalesce(p_status::public.conversation_status,status),
        unread_count=case when coalesce(p_mark_unread,false) then greatest(unread_count,1) else unread_count end,
        updated_at=now()
    where id=p_conversation_id returning * into v_row;
  return jsonb_build_object('conversation_id',v_row.id,'status',v_row.status,'unread_count',v_row.unread_count);
end;
$$;
revoke all on function public.update_conversation_workflow(uuid,text,boolean) from public,anon;
grant execute on function public.update_conversation_workflow(uuid,text,boolean) to authenticated;

create or replace function public.list_customer_notes(p_conversation_id uuid)
returns table(id uuid, customer_id uuid, content text, author_id uuid, author_name text, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_customer_id uuid; v_org_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_org_id:=private.current_org_id();
  select c.customer_id into v_customer_id from public.conversations c
    where c.id=p_conversation_id and c.organization_id=v_org_id;
  if v_customer_id is null then raise exception 'conversation_not_found' using errcode = 'P0002'; end if;
  return query select n.id,n.customer_id,n.content,n.author_id,
    coalesce(nullif(btrim(p.full_name),''),'Usuário')::text,n.created_at,n.updated_at
    from public.customer_notes n left join public.profiles p on p.id=n.author_id
    where n.organization_id=v_org_id and n.customer_id=v_customer_id
    order by n.created_at desc,n.id desc;
end;
$$;

create or replace function public.create_customer_note(p_conversation_id uuid,p_content text)
returns table(id uuid,customer_id uuid,content text,author_id uuid,author_name text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_customer_id uuid; v_org_id uuid; v_content text; v_note public.customer_notes%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_org_id:=private.current_org_id(); v_content:=btrim(coalesce(p_content,''));
  if length(v_content)<1 or length(v_content)>4000 then raise exception 'invalid_note_content' using errcode='22023'; end if;
  select c.customer_id into v_customer_id from public.conversations c
    where c.id=p_conversation_id and c.organization_id=v_org_id;
  if v_customer_id is null then raise exception 'conversation_not_found' using errcode='P0002'; end if;
  insert into public.customer_notes(organization_id,customer_id,author_id,content)
    values(v_org_id,v_customer_id,auth.uid(),v_content) returning * into v_note;
  return query select v_note.id,v_note.customer_id,v_note.content,v_note.author_id,
    coalesce(nullif(btrim(p.full_name),''),'Usuário')::text,v_note.created_at,v_note.updated_at
    from public.profiles p where p.id=v_note.author_id;
end;
$$;

create or replace function public.update_customer_note(p_conversation_id uuid,p_note_id uuid,p_content text)
returns table(id uuid,customer_id uuid,content text,author_id uuid,author_name text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_customer_id uuid; v_org_id uuid; v_content text; v_note public.customer_notes%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  v_org_id:=private.current_org_id(); v_content:=btrim(coalesce(p_content,''));
  if length(v_content)<1 or length(v_content)>4000 then raise exception 'invalid_note_content' using errcode='22023'; end if;
  select c.customer_id into v_customer_id from public.conversations c
    where c.id=p_conversation_id and c.organization_id=v_org_id;
  if v_customer_id is null then raise exception 'conversation_not_found' using errcode='P0002'; end if;
  update public.customer_notes n set content=v_content,updated_at=now()
    where n.id=p_note_id and n.customer_id=v_customer_id and n.organization_id=v_org_id
      and (n.author_id=auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.organization_id=v_org_id and p.role='admin'))
    returning * into v_note;
  if not found then raise exception 'note_not_found_or_forbidden' using errcode='P0002'; end if;
  return query select v_note.id,v_note.customer_id,v_note.content,v_note.author_id,
    coalesce(nullif(btrim(p.full_name),''),'Usuário')::text,v_note.created_at,v_note.updated_at
    from public.profiles p where p.id=v_note.author_id;
end;
$$;

create or replace function public.delete_customer_note(p_conversation_id uuid,p_note_id uuid)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_customer_id uuid; v_org_id uuid; v_deleted uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  v_org_id:=private.current_org_id();
  select c.customer_id into v_customer_id from public.conversations c
    where c.id=p_conversation_id and c.organization_id=v_org_id;
  if v_customer_id is null then raise exception 'conversation_not_found' using errcode='P0002'; end if;
  delete from public.customer_notes n where n.id=p_note_id and n.customer_id=v_customer_id and n.organization_id=v_org_id
    and (n.author_id=auth.uid() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.organization_id=v_org_id and p.role='admin'))
    returning n.id into v_deleted;
  if v_deleted is null then raise exception 'note_not_found_or_forbidden' using errcode='P0002'; end if;
  return true;
end;
$$;

revoke all on function public.list_customer_notes(uuid) from public,anon;
revoke all on function public.create_customer_note(uuid,text) from public,anon;
revoke all on function public.update_customer_note(uuid,uuid,text) from public,anon;
revoke all on function public.delete_customer_note(uuid,uuid) from public,anon;
grant execute on function public.list_customer_notes(uuid) to authenticated;
grant execute on function public.create_customer_note(uuid,text) to authenticated;
grant execute on function public.update_customer_note(uuid,uuid,text) to authenticated;
grant execute on function public.delete_customer_note(uuid,uuid) to authenticated;

create or replace function public.delete_unpaired_whatsapp_connection(p_connection_id uuid,p_expected_phone text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, private, auth, pg_temp
as $$
declare v_org_id uuid; v_role text; v_row public.whatsapp_connections%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  select p.organization_id,p.role into v_org_id,v_role from public.profiles p where p.id=auth.uid();
  if v_org_id is null or v_role is distinct from 'admin' then raise exception 'admin_required' using errcode='42501'; end if;
  select wc.* into v_row from public.whatsapp_connections wc
    where wc.id=p_connection_id and wc.organization_id=v_org_id for update;
  if not found then raise exception 'connection_not_found' using errcode='P0002'; end if;
  if v_row.phone_number is distinct from p_expected_phone then raise exception 'phone_confirmation_mismatch' using errcode='22023'; end if;
  if v_row.connection_status='connected' then raise exception 'connection_active' using errcode='55000'; end if;
  if exists(select 1 from public.conversations c where c.whatsapp_connection_id=p_connection_id) then
    raise exception 'connection_has_conversations' using errcode='55000';
  end if;
  delete from public.whatsapp_connections where id=p_connection_id;
  return jsonb_build_object('connection_id',p_connection_id,'deleted',true);
end;
$$;
revoke all on function public.delete_unpaired_whatsapp_connection(uuid,text) from public,anon;
grant execute on function public.delete_unpaired_whatsapp_connection(uuid,text) to authenticated;
notify pgrst,'reload schema';
