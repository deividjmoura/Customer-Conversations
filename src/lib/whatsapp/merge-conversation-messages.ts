import type { Message } from "@/lib/types";

/**
 * Mescla mensagens persistidas e recebidas em tempo real por ID externo,
 * preservando eventos Realtime que chegaram enquanto uma busca HTTP estava
 * em andamento. A ordenação é estável por timestamp e ID.
 */
export function mergeConversationMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of current) byId.set(message.id, message);
  for (const message of incoming) byId.set(message.id, message);

  return [...byId.values()].sort((a, b) => {
    const delta = Date.parse(a.sent_at) - Date.parse(b.sent_at);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}
