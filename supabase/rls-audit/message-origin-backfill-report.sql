-- Read-only verification for migration 0040.
-- Run against production after the migration; reports IDs/counts only.
begin transaction isolation level repeatable read read only;

select jsonb_build_object(
  'audit_rows', (select count(*) from private.message_origin_backfill_audit),
  'remaining_null_origins', (
    select count(*) from public.messages where origin_connection_id is null
  ),
  'origin_conversation_mismatches', (
    select count(*)
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.origin_connection_id is distinct from c.whatsapp_connection_id
  ),
  'tenant_mismatches', (
    select count(*)
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.organization_id is distinct from c.organization_id
  ),
  'audit_by_connection', (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.connection_id), '[]'::jsonb)
    from (
      select connection_id, count(*) as repaired_messages,
             min(message_created_at) as first_created_at,
             max(message_created_at) as last_created_at
      from private.message_origin_backfill_audit
      group by connection_id
    ) x
  ),
  'private_audit_rls_enabled', (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private'
      and c.relname = 'message_origin_backfill_audit'
  ),
  'authenticated_can_read_audit', has_table_privilege(
    'authenticated', 'private.message_origin_backfill_audit', 'select'
  ),
  'anon_can_read_audit', has_table_privilege(
    'anon', 'private.message_origin_backfill_audit', 'select'
  )
) as message_origin_backfill_report;

commit;
