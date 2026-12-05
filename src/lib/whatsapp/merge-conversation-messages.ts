import type { Message } from "@/lib/types";

const STATUS_RANK: Record<NonNullable<Message["status"]>, number> = {
  failed: 0,
  pending: 1,
  ambiguous: 1,
  sent: 2,
  delivered: 3,
  read: 4,
};

function mergeMonotonicStatus(
  prev: Message["status"] | undefined,
  next: Message["status"] | undefined,
): Message["status"] {
  if (!prev) return next ?? null;
  if (!next) return prev;
  const prevRank = STATUS_RANK[prev] ?? -1;
  const nextRank = STATUS_RANK[next] ?? -1;
  if (next === "failed" && prevRank >= 2) return prev;
  if (prev === "failed" && nextRank >= 1) return next;
  return nextRank >= prevRank ? next : prev;
}

function mergeSingleMessage(existing: Message, incoming: Message): Message {
  const merged: Message = { ...existing, ...incoming };
  merged.status = mergeMonotonicStatus(existing.status, incoming.status);

  // Tombstone (revoked_at) is irreversible: an older HTTP snapshot cannot un-revoke.
  const revokedAt = existing.revoked_at ?? incoming.revoked_at ?? null;
  if (revokedAt) {
    merged.revoked_at = revokedAt;
    merged.content = "";
  } else {
    const existingEditMs = existing.edited_at ? Date.parse(existing.edited_at) : Number.NEGATIVE_INFINITY;
    const incomingEditMs = incoming.edited_at ? Date.parse(incoming.edited_at) : Number.NEGATIVE_INFINITY;
    if (existingEditMs > incomingEditMs) {
      merged.edited_at = existing.edited_at;
      merged.content = existing.content;
    }
  }

  // Media readiness is monotonic: once ready with a storage path/URL, do not regress to pending.
  if (existing.media_download_status === "ready" && incoming.media_download_status === "pending") {
    merged.media_download_status = "ready";
    merged.media_storage_path = existing.media_storage_path ?? incoming.media_storage_path;
    merged.media_url = existing.media_url ?? incoming.media_url;
  }

  return merged;
}

/**
 * Mescla mensagens persistidas e recebidas em tempo real por ID,
 * preservando eventos Realtime que chegaram enquanto uma busca HTTP estava
 * em andamento e aplicando resolução monotônica contra pacotes fora de ordem.
 */
export function mergeConversationMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of current) byId.set(message.id, message);
  for (const message of incoming) {
    const existing = byId.get(message.id);
    byId.set(message.id, existing ? mergeSingleMessage(existing, message) : message);
  }

  return [...byId.values()].sort((a, b) => {
    const delta = Date.parse(a.sent_at) - Date.parse(b.sent_at);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}
