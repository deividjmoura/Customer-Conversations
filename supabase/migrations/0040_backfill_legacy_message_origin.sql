-- 0040_backfill_legacy_message_origin.sql
--
-- Reconstructs the explicit origin for legacy messages created before 0038.
--
-- Evidence used (not a blanket assumption):
--   * 0031 defines ingest_baileys_message_v3(p_connection_id, ...). The RPC
--     validates that connection and creates/looks up the conversation using
--     (organization_id, whatsapp_connection_id, chat_jid), then inserts the
--     message into that exact conversation.
--   * The deployed service calls that RPC with the session's connectionId.
--   * Before 0038, no database routine updates conversations.whatsapp_connection_id.
--     The 0038 trigger now makes that identity immutable.
--   * Production audit found all NULL-origin rows predate 0038, have external
--     message IDs, and have no tenant or conflicting-origin mismatches.
--
-- This migration records a minimal private audit row for every repaired message.
-- It never changes message content, timestamps, conversation membership,
-- storage paths, contacts, notes, or WhatsApp credentials.

begin;

set local lock_timeout = '10s';
set local statement_timeout = '90s';

create table if not exists private.message_origin_backfill_audit (
  message_id uuid primary key,
  conversation_id uuid not null,
  connection_id uuid not null,
  organization_id uuid not null,
  source text not null check (source in ('live', 'history')),
  message_created_at timestamptz not null,
  evidence_code text not null
    check (evidence_code = 'legacy_scoped_ingestion_v3'),
  repaired_at timestamptz not null default now()
);

alter table private.message_origin_backfill_audit enable row level security;
revoke all on table private.message_origin_backfill_audit
  from public, anon, authenticated, service_role;

comment on table private.message_origin_backfill_audit is
  'Private audit of legacy message origin repairs. Stores identifiers and provenance only; no message content, phone numbers, media paths, or credentials.';

-- Freeze the relevant identity/data rows while preconditions and the repair run.
lock table public.messages in access exclusive mode;
lock table public.conversations, public.whatsapp_connections, public.sellers in share mode;

do $$
declare
  v_unattributed bigint;
  v_ineligible bigint;
  v_conflicting bigint;
  v_duplicate_external_ids bigint;
  v_expected bigint;
  v_updated bigint;
begin
  if exists (select 1 from private.message_origin_backfill_audit) then
    raise exception 'legacy_origin_backfill_already_audited';
  end if;

  select count(*)
    into v_unattributed
  from public.messages m
  where m.origin_connection_id is null;

  select count(*)
    into v_ineligible
  from public.messages m
  left join public.conversations c on c.id = m.conversation_id
  left join public.whatsapp_connections wc on wc.id = c.whatsapp_connection_id
  left join public.sellers s on s.id = c.seller_id
  where m.origin_connection_id is null
    and (
      m.created_at >= timestamptz '2026-12-03 18:27:12+00'
      or m.external_message_id is null
      or length(trim(m.external_message_id)) = 0
      or m.source not in ('live', 'history')
      or c.id is null
      or c.whatsapp_connection_id is null
      or c.organization_id is distinct from m.organization_id
      or wc.id is null
      or wc.organization_id is distinct from c.organization_id
      or s.id is null
      or s.organization_id is distinct from c.organization_id
    );

  select count(*)
    into v_conflicting
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.organization_id is distinct from c.organization_id
     or (m.origin_connection_id is not null
         and m.origin_connection_id is distinct from c.whatsapp_connection_id);

  select count(*)
    into v_duplicate_external_ids
  from (
    select m.conversation_id, m.external_message_id
    from public.messages m
    where m.origin_connection_id is null
      and m.external_message_id is not null
    group by m.conversation_id, m.external_message_id
    having count(*) > 1
  ) duplicates;

  if v_ineligible > 0 then
    raise exception 'legacy_origin_backfill_ineligible_rows: %', v_ineligible;
  end if;
  if v_conflicting > 0 then
    raise exception 'legacy_origin_backfill_conflicting_rows: %', v_conflicting;
  end if;
  if v_duplicate_external_ids > 0 then
    raise exception 'legacy_origin_backfill_duplicate_external_ids: %', v_duplicate_external_ids;
  end if;

  v_expected := v_unattributed;

  -- The normal identity trigger deliberately makes origin immutable. Disable
  -- only that trigger inside this single transaction, after all evidence checks.
  execute 'alter table public.messages disable trigger messages_connection_identity';

  insert into private.message_origin_backfill_audit (
    message_id,
    conversation_id,
    connection_id,
    organization_id,
    source,
    message_created_at,
    evidence_code
  )
  select
    m.id,
    c.id,
    c.whatsapp_connection_id,
    m.organization_id,
    m.source,
    m.created_at,
    'legacy_scoped_ingestion_v3'
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.origin_connection_id is null;

  update public.messages m
  set origin_connection_id = c.whatsapp_connection_id
  from public.conversations c
  where c.id = m.conversation_id
    and m.origin_connection_id is null;

  get diagnostics v_updated = row_count;

  execute 'alter table public.messages enable trigger messages_connection_identity';

  if v_updated <> v_expected then
    raise exception 'legacy_origin_backfill_count_mismatch: expected %, updated %',
      v_expected, v_updated;
  end if;

  if exists (
    select 1
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.origin_connection_id is null
       or m.origin_connection_id is distinct from c.whatsapp_connection_id
       or m.organization_id is distinct from c.organization_id
  ) then
    raise exception 'legacy_origin_backfill_postcondition_failed';
  end if;
end;
$$;

comment on column public.messages.origin_connection_id is
  'Explicit WhatsApp connection provenance. Legacy rows were repaired only when their scoped ingestion RPC and immutable conversation identity proved the origin; future NULL values remain unproven and block destructive connection purges.';

notify pgrst, 'reload schema';

commit;
