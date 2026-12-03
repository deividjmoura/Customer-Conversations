export interface PhoneScope {
  mode: "all" | "single" | "multiple";
  connectionIds: string[];
}

/** Malformed/empty restricted scopes mean NONE, never implicitly all. */
export function normalizePhoneScope(value: PhoneScope): PhoneScope {
  const ids = Array.isArray(value?.connectionIds)
    ? [...new Set(value.connectionIds.filter((id) => typeof id === "string" && id.trim() === id && id.length > 0))].sort()
    : [];
  if (value?.mode === "all") return { mode: "all", connectionIds: [] };
  if (value?.mode === "single") return { mode: "single", connectionIds: ids.length === 1 ? ids : [] };
  return { mode: "multiple", connectionIds: value?.mode === "multiple" ? ids : [] };
}

/** Dashboard URL adapter. Absent mode preserves the existing single-inbox URL. */
export function phoneScopeFromParams(params: { mode?: unknown; connectionIds?: unknown }): PhoneScope | undefined {
  if (params.mode === undefined && params.connectionIds === undefined) return undefined;
  if (typeof params.mode !== "string" || (params.connectionIds !== undefined && typeof params.connectionIds !== "string")) {
    return { mode: "multiple", connectionIds: [] };
  }
  return normalizePhoneScope({ mode: params.mode as PhoneScope["mode"],
    connectionIds: typeof params.connectionIds === "string" ? params.connectionIds.split(",") : [] });
}

/** IDs must come from an authorized connection list, NOT from content/phone suffixes. */
export function isConnectionInPhoneScope(scope: PhoneScope, connectionId: unknown, authorizedIds: readonly string[]): boolean {
  if (typeof connectionId !== "string" || !connectionId || !authorizedIds.includes(connectionId)) return false;
  const normalized = normalizePhoneScope(scope);
  return normalized.mode === "all" || normalized.connectionIds.includes(connectionId);
}

export interface EventOrigin {
  id: string;
  whatsapp_connection_id: string;
}
export interface ScopedEvent {
  conversation_id: string;
  origin_connection_id?: string | null;
}

/** Conversation metadata is RLS-protected; explicit message provenance must agree with it. */
export function isEventInPhoneScope(scope: PhoneScope, event: ScopedEvent, origin: EventOrigin | null | undefined, authorizedIds: readonly string[]): boolean {
  return Boolean(origin && origin.id === event.conversation_id
    && (event.origin_connection_id == null || event.origin_connection_id === origin.whatsapp_connection_id)
    && isConnectionInPhoneScope(scope, origin.whatsapp_connection_id, authorizedIds));
}

interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** Instance per UI session/user. No module-global selection or storage-event synchronization. */
export function createPhoneEventGate(options: { scope: PhoneScope; authorizedIds: readonly string[]; storage?: StorageLike; storageKey?: string }) {
  let scope: PhoneScope;
  let authorizedIds: string[] = [];
  let signature = "";
  let generation = 0;
  let active = true;
  const seen = new Set<string>();
  // Only opaque conversation/message IDs. Retained across route remount/reconnect in THIS tab.
  try {
    const saved: unknown = options.storageKey ? JSON.parse(options.storage?.getItem(options.storageKey) ?? "[]") : [];
    if (Array.isArray(saved)) for (const id of saved.slice(-2000)) if (typeof id === "string") seen.add(id);
  } catch { /* In-memory dedup remains available if storage is blocked. */ }
  function update(next: PhoneScope, nextAuthorized: readonly string[]) {
    const normalized = normalizePhoneScope(next);
    const ids = [...new Set(nextAuthorized)].sort();
    const nextSignature = JSON.stringify([normalized, ids]);
    if (nextSignature !== signature) { generation++; signature = nextSignature; }
    scope = normalized;
    authorizedIds = ids;
  }
  update(options.scope, options.authorizedIds);
  return {
    update,
    token: () => generation,
    invalidate() { generation++; },
    setActive(value: boolean) { active = value; },
    isCurrent(token: number) { return active && token === generation; },
    allows(event: ScopedEvent, origin: EventOrigin | null | undefined, token = generation) {
      return active && token === generation && isEventInPhoneScope(scope, event, origin, authorizedIds);
    },
    claim(messageId: string, conversationId: string) {
      if (!active || !messageId || !conversationId) return false;
      const id = JSON.stringify([conversationId, messageId]);
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > 2000) seen.delete(seen.values().next().value!);
      try { if (options.storageKey) options.storage?.setItem(options.storageKey, JSON.stringify([...seen])); } catch { /* best effort */ }
      return true;
    },
  };
}
