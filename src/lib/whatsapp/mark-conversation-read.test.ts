import { describe, expect, it, vi } from "vitest";
import { markConversationRead } from "./mark-conversation-read";

describe("markConversationRead", () => {
  it("retorna o contador confirmado pelo servidor", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ conversationId: "conversation-1", unreadCount: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));

    await expect(markConversationRead("conversation-1", fetcher)).resolves.toBe(0);
    expect(fetcher).toHaveBeenCalledWith("/api/conversations/conversation-1/read", expect.objectContaining({
      method: "POST",
      cache: "no-store",
    }));
  });

  it("rejeita HTTP 500 em vez de assumir que a leitura foi persistida", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("{}", { status: 500 }));
    await expect(markConversationRead("conversation-1", fetcher)).rejects.toThrow(
      "Não foi possível confirmar a leitura da conversa.",
    );
  });

  it("rejeita resposta que não corresponde à conversa solicitada", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ conversationId: "another-conversation", unreadCount: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    await expect(markConversationRead("conversation-1", fetcher)).rejects.toThrow(
      "Resposta inválida ao confirmar a leitura da conversa.",
    );
  });
});
