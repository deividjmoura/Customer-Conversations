-- ONLY on an authorized offline snapshot/read replica, with a read-only audit role.
-- Does not read content, contact names, phone suffixes or credentials.
-- Works both before and after 0038 (to_jsonb accesses the optional provenance column).
begin transaction isolation level repeatable read read only;
with
confirmed as (
  select 'conversation_tenant_mismatch' as reason, c.id as conversation_id,
    null::uuid as message_id, c.whatsapp_connection_id as assigned_connection_id,
    null::uuid as recorded_origin_connection_id
  from public.conversations c
  join public.whatsapp_connections wc on wc.id = c.whatsapp_connection_id
  left join public.customers cust on cust.id = c.customer_id
  join public.sellers s on s.id = c.seller_id
  where c.organization_id <> wc.organization_id or c.organization_id <> s.organization_id
    or (cust.id is not null and cust.organization_id <> c.organization_id)
  union all
  select 'message_tenant_or_recorded_origin_mismatch', c.id, m.id, c.whatsapp_connection_id,
    (to_jsonb(m)->>'origin_connection_id')::uuid
  from public.messages m join public.conversations c on c.id = m.conversation_id
  where m.organization_id <> c.organization_id
    or ((to_jsonb(m)->>'origin_connection_id') is not null
      and (to_jsonb(m)->>'origin_connection_id')::uuid <> c.whatsapp_connection_id)
),
suspected as (
  -- Reused external IDs across chats in ONE connection merit inspection, not repair.
  -- The same ID across DIFFERENT connections alone is normal, not evidence of corruption.
  select c.whatsapp_connection_id, m.external_message_id,
    array_agg(distinct c.id order by c.id) as conversation_ids,
    array_agg(distinct c.chat_jid order by c.chat_jid) as chat_jids,
    array_agg(distinct m.source order by m.source) as ingestion_sources
  from public.messages m join public.conversations c on c.id = m.conversation_id
  where m.external_message_id is not null
  group by c.whatsapp_connection_id, m.external_message_id
  having count(distinct c.id) > 1
),
duplicate_conversations as (
  select organization_id, whatsapp_connection_id, chat_jid, array_agg(id order by id) as conversation_ids
  from public.conversations group by organization_id, whatsapp_connection_id, chat_jid having count(*) > 1
)
select jsonb_build_object(
  'report_version', 1,
  'scope', 'visible snapshot rows; RLS applies; use an authorized full-snapshot role for tenant consistency checks',
  'confirmed_count', (select count(*) from confirmed),
  'confirmed', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from confirmed order by conversation_id,message_id limit 500) x), '[]'::jsonb),
  'suspected_count', (select count(*) from suspected),
  'suspected', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from suspected order by whatsapp_connection_id,external_message_id limit 500) x), '[]'::jsonb),
  'duplicate_conversations', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from duplicate_conversations limit 500) x), '[]'::jsonb),
  'inconclusive', jsonb_build_object(
    'legacy_message_count', (select count(*) from public.messages m where to_jsonb(m)->>'origin_connection_id' is null),
    'sources', (select jsonb_object_agg(source, n) from (select coalesce(source,'unknown') as source,count(*) n from public.messages group by source) counts),
    'independent_journal_evidence', 'not supplied; external ID plus current conversation is not proof of original account',
    'action', 'preserve; compare authenticated owner/session UUID + chat JID + external ID with trusted ingestion receipts before any repair'
  ),
  'repair_executed', false
) as history_origin_report;
commit;
