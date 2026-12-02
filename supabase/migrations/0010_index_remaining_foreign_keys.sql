-- Cover remaining foreign keys and common tenant filters.
-- These indexes are useful as real customer and conversation data grows.

create index if not exists idx_access_log_organization
  on public.admin_conversation_access (organization_id);

create index if not exists idx_conversations_whatsapp_connection
  on public.conversations (whatsapp_connection_id);

create index if not exists idx_messages_organization
  on public.messages (organization_id);

create index if not exists idx_profiles_organization
  on public.profiles (organization_id);
