-- 0046_fix_legal_acceptance_uniqueness_for_connection_purge.sql
-- The account-document uniqueness rule must not include WhatsApp connection
-- consents. Those records are connection-scoped and ON DELETE SET NULL turns
-- them into historical rows with no live connection; several such rows for
-- the same user/version are valid (one per previously connected number).
-- Including whatsapp_connection_consent in the partial unique index caused
-- connection purge to fail with 23505 while PostgreSQL applied the FK action.

begin;

drop index if exists public.legal_acceptances_account_doc_uidx;

create unique index legal_acceptances_account_doc_uidx
  on public.legal_acceptances (user_id, organization_id, document_type, document_version)
  where whatsapp_connection_id is null
    and document_type in ('terms_of_use', 'privacy_policy');

comment on index public.legal_acceptances_account_doc_uidx is
  'Prevents duplicate account-level Terms/Privacy acceptances; WhatsApp consents remain independently auditable after connection deletion.';

notify pgrst, 'reload schema';

commit;
