import { describe, expect, it } from "vitest";
import type { ConversationSummary, Message } from "@/lib/types";
import { hasMetadataOnlyConversationUpdate, mergeRealtimeConversationRow, mergeRealtimeMessageSummary } from "./realtime-inbox";

const conversation: ConversationSummary = {
  id: "conv-1", organization_id: "org-1", whatsapp_connection_id: "conn-1",
  status: "open", unread_count: 2, last_message_at: "2026-12-04T10:00:00.000Z",
  created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-04T10:00:00.000Z",
  customer_name: "Ana Costa", customer_phone: "+5547999990000", customer_avatar: null,
  seller_id: "seller-1", seller_name: "Atendimento", seller_avatar: null,
  connection_phone: "+5547999991111", connection_type: "business", connection_status: "connected",
  last_message_content: "Mensagem anterior", last_message_type: "text",
};
const message: Message = {
  id: "msg-2", organization_id: "org-1", conversation_id: "conv-1", external_message_id: "ext-2",
  direction: "inbound", message_type: "text", content: "Nova mensagem", media_url: null,
  media_mime_type: null, media_filename: null, media_size_bytes: null, status: null,
  sender_name: "Ana", sent_at: "2026-12-04T10:01:00.000Z", created_at: "2026-12-04T10:01:01.000Z",
  source: "live",
};

describe("Realtime inbox reconciliation", () => {
  it("updates the preview immediately for a newer message", () => {
    const result = mergeRealtimeMessageSummary(conversation, message);
    expect(result.last_message_content).toBe("Nova mensagem");
    expect(result.last_message_at).toBe(message.sent_at);
    expect(result.unread_count).toBe(2);
  });

  it("does not let a delayed history event replace a newer preview", () => {
    const result = mergeRealtimeMessageSummary(conversation, {
      ...message, sent_at: "2026-12-04T09:00:00.000Z", content: "Histórico antigo", source: "history",
    });
    expect(result).toBe(conversation);
  });

  it("applies authoritative unread and timestamp fields without dropping contact data", () => {
    const result = mergeRealtimeConversationRow(conversation, {
      id: conversation.id, whatsapp_connection_id: conversation.whatsapp_connection_id,
      unread_count: 0, last_message_at: message.sent_at, updated_at: "2026-12-04T10:01:01.000Z",
    });
    expect(result.unread_count).toBe(0);
    expect(result.customer_name).toBe("Ana Costa");
    expect(result.last_message_at).toBe(message.sent_at);
  });

  it("distinguishes message updates from metadata-only updates that need a refresh", () => {
    expect(hasMetadataOnlyConversationUpdate(conversation, {
      id: conversation.id, whatsapp_connection_id: conversation.whatsapp_connection_id,
      unread_count: 3, last_message_at: message.sent_at, updated_at: "2026-12-04T10:01:01.000Z",
    })).toBe(false);
    expect(hasMetadataOnlyConversationUpdate(conversation, {
      id: conversation.id, whatsapp_connection_id: conversation.whatsapp_connection_id,
      updated_at: "2026-12-04T10:02:00.000Z",
    })).toBe(true);
  });
});
