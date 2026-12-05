import type { Message, MessageStatus } from "@/lib/types";

const STATUS_RANK: Record<MessageStatus, number> = {
  failed: 0,
  sent: 3,
  delivered: 4,
  read: 5,
};

function mergeStatus(current: MessageStatus | null, incoming: MessageStatus | null): MessageStatus | null {
  if (incoming === null) return current;
  if (current === null) return incoming;
  return STATUS_RANK[incoming] >= STATUS_RANK[current] ? incoming : current;
}

/**
 * Mescla snapshots HTTP e eventos Realtime sem permitir que um snapshot
 * atrasado apague ou regrida o status de entrega já observado.
 */
export function mergeConversationMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of current) byId.set(message.id, message);
  for (const message of incoming) {
    const existing = byId.get(message.id);
    byId.set(message.id, existing
      ? { ...existing, ...message, status: mergeStatus(existing.status, message.status) }
      : message);
  }

  return [...byId.values()].sort((a, b) => {
    const delta = Date.parse(a.sent_at) - Date.parse(b.sent_at);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}
