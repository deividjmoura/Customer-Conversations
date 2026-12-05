import type { ConversationSummary, Message } from "@/lib/types";

export type RealtimeConversationRow = Partial<ConversationSummary> & {
  id: string;
  whatsapp_connection_id: string;
};

export function mergeRealtimeMessageSummary(conversation: ConversationSummary, message: Message): ConversationSummary {
  const incomingAt = Date.parse(message.sent_at);
  const currentAt = conversation.last_message_at ? Date.parse(conversation.last_message_at) : Number.NEGATIVE_INFINITY;
  if (Number.isFinite(incomingAt) && Number.isFinite(currentAt) && incomingAt < currentAt) return conversation;
  const previewContent = message.revoked_at ? "Mensagem apagada" : message.content;
  return {
    ...conversation,
    last_message_at: message.sent_at,
    last_message_content: previewContent,
    last_message_type: message.message_type,
    last_message_direction: message.direction,
    last_message_status: message.status ?? conversation.last_message_status ?? null,
  };
}

export function mergeRealtimeConversationRow(conversation: ConversationSummary, row: RealtimeConversationRow): ConversationSummary {
  return {
    ...conversation,
    ...(row.status !== undefined ? { status: row.status } : {}),
    ...(row.unread_count !== undefined ? { unread_count: row.unread_count } : {}),
    ...(row.last_message_at !== undefined ? { last_message_at: row.last_message_at } : {}),
    ...(row.archived_at !== undefined ? { archived_at: row.archived_at } : {}),
    ...(row.updated_at !== undefined ? { updated_at: row.updated_at } : {}),
  };
}

export function hasMetadataOnlyConversationUpdate(current: ConversationSummary, next: RealtimeConversationRow): boolean {
  const messageStateChanged =
    (next.last_message_at !== undefined && next.last_message_at !== current.last_message_at) ||
    (next.unread_count !== undefined && next.unread_count !== current.unread_count);
  return Boolean(!messageStateChanged && next.updated_at && current.updated_at && next.updated_at !== current.updated_at);
}
