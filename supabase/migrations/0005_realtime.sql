-- =====================================================================
-- 0005_realtime.sql
-- Prepara o Supabase Realtime para novas mensagens e conversas.
-- A interface já está preparada para assinar estes canais; a
-- entrega em tempo real será ativada quando o conector WhatsApp
-- externo começar a gravar mensagens.
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.messages;
    exception when duplicate_object then null; end;

    begin
      alter publication supabase_realtime add table public.conversations;
    exception when duplicate_object then null; end;
  end if;
end $$;

-- Índice auxiliar para consultas de tempo real por janela de tempo.
create index if not exists idx_messages_created_at
  on public.messages (conversation_id, created_at desc);
