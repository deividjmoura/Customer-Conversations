-- =====================================================================
-- 0026_global_whatsapp_phone_uniqueness.sql
-- A phone number identifies one WhatsApp account in this deployment.
-- The checks in ensure_whatsapp_connection (0018) and
-- register_whatsapp_connection (0022) provide friendly errors, but they
-- cannot prevent two concurrent requests from passing the checks at once.
-- This database constraint is the final, race-safe guarantee.
--
-- Existing duplicate groups are reported before the index is created.
-- No rows are deleted, reassigned, or selected automatically. Resolve any
-- reported duplicates deliberately, then rerun this migration.
-- =====================================================================

do $$
declare
  v_duplicate_groups bigint;
begin
  select count(*)
    into v_duplicate_groups
  from (
    select wc.phone_number
    from public.whatsapp_connections wc
    group by wc.phone_number
    having count(*) > 1
  ) duplicates;

  if v_duplicate_groups > 0 then
    raise exception
      'cannot_create_global_whatsapp_phone_unique_index: % duplicate phone groups exist; resolve them explicitly before retrying',
      v_duplicate_groups
      using errcode = '23505';
  end if;
end;
$$;

-- Global rather than organization-scoped: a WhatsApp number must not be
-- registered to two connections, even when those connections belong to
-- different organizations. E.164 normalization is enforced by the RPCs.
create unique index whatsapp_connections_phone_number_global_uidx
  on public.whatsapp_connections (phone_number);

comment on index public.whatsapp_connections_phone_number_global_uidx is
  'Enforces one WhatsApp phone number per deployment across all organizations; closes concurrent registration races.';
