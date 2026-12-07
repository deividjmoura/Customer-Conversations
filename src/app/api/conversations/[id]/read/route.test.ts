import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { memberGuardMock, sendReceiptsMock } = vi.hoisted(() => ({
  memberGuardMock: vi.fn(),
  sendReceiptsMock: vi.fn(),
}));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireMemberRequest: memberGuardMock }));
vi.mock("@/lib/whatsapp/connection-service", () => ({
  sendConnectionReadReceipts: sendReceiptsMock,
}));

import { POST } from "./route";

const SITE = "https://customer-conversations.example";
const supabase = {
  rpc: vi.fn(),
  from: vi.fn(() => {
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({ data: { id: "conversation-1" }, error: null })),
    };
    return chain;
  }),
};

function call(id = "conversation-1", { body = "{}", connectionId }: { body?: string; connectionId?: string } = {}) {
  return POST(
    new NextRequest(`${SITE}/api/conversations/${id}/read`, {
      method: "POST",
      headers: {
        origin: SITE,
        "content-type": "application/json",
        ...(connectionId ? { "x-whatsapp-connection-id": connectionId } : {}),
      },
      body,
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/conversations/[id]/read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    memberGuardMock.mockResolvedValue({ ok: true, supabase, userId: "user-1" });
    supabase.rpc.mockResolvedValue({ data: { unread_count: 0 }, error: null });
    sendReceiptsMock.mockResolvedValue({ ok: true, status: 200, data: { sent: 2 } });
  });

  it("zera o contador via RPC escopada por organização", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversationId: "conversation-1", unreadCount: 0 });
    expect(supabase.rpc).toHaveBeenCalledWith("mark_conversation_read", {
      p_conversation_id: "conversation-1",
    });
  });

  it("traduz conversa inexistente", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "conversation_not_found" } });
    expect((await call("missing")).status).toBe(404);
  });

  it("não expõe detalhes internos em falhas genéricas", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "permission denied for table" } });
    const response = await call();
    expect(response.status).toBe(500);
    expect((await response.json()).error).not.toContain("permission denied");
  });

  it("repassa as chaves Baileys para confirmações de leitura quando informado", async () => {
    const body = JSON.stringify({
      messages: [
        { remoteJid: "5511999999999@s.whatsapp.net", id: "m1" },
        { remoteJid: "5511888888888@s.whatsapp.net", id: "m2", participant: "5511777777777@s.whatsapp.net" },
        { remoteJid: "", id: "invalid" },
        { id: "no-remote" },
      ],
    });
    const response = await call("conversation-1", { body, connectionId: "11111111-1111-1111-1111-111111111111" });
    expect(response.status).toBe(200);
    expect(sendReceiptsMock).toHaveBeenCalledTimes(1);
    const [connectionId, messages] = sendReceiptsMock.mock.calls[0];
    expect(connectionId).toBe("11111111-1111-1111-1111-111111111111");
    expect(messages).toEqual([
      { remoteJid: "5511999999999@s.whatsapp.net", id: "m1" },
      { remoteJid: "5511888888888@s.whatsapp.net", id: "m2", participant: "5511777777777@s.whatsapp.net" },
    ]);
  });

  it("não repassar recibos sem chaves válidas nem sem conexão", async () => {
    await call("conversation-1", { body: JSON.stringify({ messages: [{ remoteJid: "", id: "x" }] }) });
    await call("conversation-1", {
      body: JSON.stringify({ messages: [{ remoteJid: "5511999999999@s.whatsapp.net", id: "m1" }] }),
    });
    expect(sendReceiptsMock).not.toHaveBeenCalled();
  });

  it("a leitura interna segue mesmo se o envio de recibos falhar", async () => {
    sendReceiptsMock.mockRejectedValue(new Error("service down"));
    const body = JSON.stringify({
      messages: [{ remoteJid: "5511999999999@s.whatsapp.net", id: "m1" }],
    });
    const response = await call("conversation-1", { body, connectionId: "11111111-1111-1111-1111-111111111111" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversationId: "conversation-1", unreadCount: 0 });
  });
});
