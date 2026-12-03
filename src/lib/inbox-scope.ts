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

export type InboxScopeMode = "single" | "multiple" | "all";

export function normalizeConnectionIds(connections: ConnectionOverview[], requested: string[]): string[] {
  const allowed = new Set(connections.map((connection) => connection.id));
  return [...new Set(requested)].filter((id) => allowed.has(id));
}

export function isConnectionInInboxScope(connectionId: string, mode: InboxScopeMode, selectedIds: string[]): boolean {
  return mode === "all" || selectedIds.includes(connectionId);
}

export function scopeConversations(rows: ConversationSummary[], connectionIds: string | string[] | null, archived = false, includeAll = false) {
  const ids = Array.isArray(connectionIds) ? connectionIds : connectionIds ? [connectionIds] : [];
  return rows.filter((c) => (includeAll || ids.includes(c.whatsapp_connection_id)) && Boolean(c.archived_at) === archived);
}

export function inboxUrl(connectionId: string, conversationId?: string, archived = false): string {
  const params = new URLSearchParams({ connection: connectionId });
  if (conversationId) params.set("conversation", conversationId);
  if (archived) params.set("archived", "1");
  return `/dashboard?${params}`;
}

export function inboxScopeUrl(mode: InboxScopeMode, connectionIds: string[], conversationId?: string, archived = false): string {
  const params = new URLSearchParams();
  if (mode === "all") params.set("scope", "all");
  else if (connectionIds.length === 1) params.set("connection", connectionIds[0]);
  else if (connectionIds.length > 1) params.set("connections", connectionIds.join(","));
  if (conversationId) params.set("conversation", conversationId);
  if (archived) params.set("archived", "1");
  return `/dashboard?${params}`;
}
