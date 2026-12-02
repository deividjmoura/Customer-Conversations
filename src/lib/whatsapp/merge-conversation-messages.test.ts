import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/types";
import { mergeConversationMessages } from "./merge-conversation-messages";

function message(id: string, sentAt: string, content = id): Message {
  return {
    id,
    conversation_id: "conversation-1",
    external_message_id: id,
    direction: "inbound",
    message_type: "text",
    content,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    media_storage_path: null,
    media_download_status: null,
    media_is_gif: false,
    status: null,
    sender_name: null,
    sent_at: sentAt,
    created_at: sentAt,
    source: "live",
  } as Message;
}

describe("mergeConversationMessages", () => {
  it("preserva mensagem Realtime que chegou durante uma busca HTTP atrasada", () => {
    const live = message("live-2", "2026-12-02T12:00:02.000Z");
    const persistedSnapshot = message("db-1", "2026-12-02T12:00:01.000Z");

    const result = mergeConversationMessages([live], [persistedSnapshot]);

    expect(result.map((item) => item.id)).toEqual(["db-1", "live-2"]);
  });

  it("deduplica mensagens presentes no Realtime e na resposta HTTP", () => {
    const realtime = message("same-id", "2026-12-02T12:00:01.000Z", "realtime");
    const database = message("same-id", "2026-12-02T12:00:01.000Z", "database");

    const result = mergeConversationMessages([realtime], [database]);

    expect(result).toHaveLength(1);
    expect(result[0].content).toBe("database");
  });

  it("ordena mensagens por horário e desempata pelo ID", () => {
    const result = mergeConversationMessages(
      [message("b", "2026-12-02T12:00:01.000Z")],
      [message("a", "2026-12-02T12:00:01.000Z"), message("c", "2026-12-02T12:00:02.000Z")],
    );

    expect(result.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });
});
