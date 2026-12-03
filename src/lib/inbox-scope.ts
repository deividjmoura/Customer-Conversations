import type { ConnectionOverview, ConversationSummary } from "./types";

/** No implicit all-account scope. A stale/deleted preference falls back safely. */
export function resolveConnectionId(connections: ConnectionOverview[], preferred?: string | null): string | null {
  return connections.find((c) => c.id === preferred)?.id
    ?? connections.find((c) => c.connection_status === "connected")?.id
    ?? connections[0]?.id ?? null;
}

export function inboxPreferenceKey(userId: string): string {
  return `cc-inbox-${userId}`;
}

export function scopeConversations(rows: ConversationSummary[], connectionId: string | null, archived = false) {
  return rows.filter((c) => c.whatsapp_connection_id === connectionId && Boolean(c.archived_at) === archived);
}

export function inboxUrl(connectionId: string, conversationId?: string, archived = false): string {
  const params = new URLSearchParams({ connection: connectionId });
  if (conversationId) params.set("conversation", conversationId);
  if (archived) params.set("archived", "1");
  return `/dashboard?${params}`;
}
