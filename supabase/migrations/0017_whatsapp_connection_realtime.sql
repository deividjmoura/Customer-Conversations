-- Publish connection status changes so the dashboard can reflect each
-- WhatsApp account independently. RLS remains enabled on the source table.

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.whatsapp_connections;
    exception when duplicate_object then null; end;
  end if;
end $$;
