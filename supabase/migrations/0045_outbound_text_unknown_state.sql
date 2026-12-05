-- 0045_outbound_text_unknown_state.sql
-- Persist ambiguous outbound text sends so retries cannot dispatch duplicates.
-- An observed WhatsApp echo may still reconcile unknown -> sent.

begin;

alter table public.whatsapp_outbound_text_requests
  add column if not exists unknown_reason text;

alter table public.whatsapp_outbound_text_requests
  drop constraint if exists whatsapp_outbound_text_requests_status_check,
  drop constraint if exists whatsapp_outbound_text_request_message_check;

alter table public.whatsapp_outbound_text_requests
  add constraint whatsapp_outbound_text_requests_status_check
    check (status in ('pending', 'unknown', 'sent')),
  add constraint whatsapp_outbound_text_request_message_check
    check (
      (status in ('pending', 'unknown') and external_message_id is null)
      or (status = 'sent' and external_message_id is not null)
    );

create or replace function public.mark_whatsapp_outbound_text_request_unknown(
  p_connection_id uuid,
  p_request_id uuid,
  p_reason text default 'transport_ambiguous'
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_connection_id is null
     or p_request_id is null
     or p_reason is null
     or p_reason !~ '^[a-z0-9_]{1,64}$' then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_text_requests
  set status = 'unknown', unknown_reason = p_reason, updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status = 'pending';

  if found then return true; end if;

  -- Idempotent success if a concurrent echo already reconciled the request.
  return exists (
    select 1
    from public.whatsapp_outbound_text_requests
    where connection_id = p_connection_id
      and request_id = p_request_id
      and status in ('unknown', 'sent')
  );
end;
$$;

revoke all on function public.mark_whatsapp_outbound_text_request_unknown(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.mark_whatsapp_outbound_text_request_unknown(uuid, uuid, text)
  to service_role;

create or replace function public.complete_whatsapp_outbound_text_request(
  p_connection_id uuid,
  p_request_id uuid,
  p_external_message_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_connection_id is null
     or p_request_id is null
     or p_external_message_id is null
     or length(p_external_message_id) < 1
     or length(p_external_message_id) > 200 then
    raise exception 'invalid_text_request' using errcode = '22023';
  end if;

  update public.whatsapp_outbound_text_requests
  set status = 'sent', external_message_id = p_external_message_id, unknown_reason = null, updated_at = now()
  where connection_id = p_connection_id
    and request_id = p_request_id
    and status in ('pending', 'unknown');

  if found then return true; end if;

  return exists (
    select 1
    from public.whatsapp_outbound_text_requests
    where connection_id = p_connection_id
      and request_id = p_request_id
      and status = 'sent'
      and external_message_id = p_external_message_id
  );
end;
$$;

revoke all on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.complete_whatsapp_outbound_text_request(uuid, uuid, text)
  to service_role;

notify pgrst, 'reload schema';

commit;
