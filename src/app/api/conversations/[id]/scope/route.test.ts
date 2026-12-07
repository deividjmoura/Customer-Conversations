import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock, fromMock, getUserMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  fromMock: vi.fn(),
  getUserMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

import { GET } from "./route";

describe("GET /api/conversations/[id]/scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    createClientMock.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });
  });

  it("rejeita identificador malformado antes de consultar o banco", async () => {
    const res = await GET(new Request("https://app.example.com/api/conversations/not-a-uuid/scope"), {
      params: Promise.resolve({ id: "not-a-uuid" }),
    });
    expect(res.status).toBe(400);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("consulta conversations com joins diretos sem usar conversation_summaries", async () => {
    const convId = "11111111-1111-4111-8111-111111111111";
    const connId = "22222222-2222-4222-8222-222222222222";
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: convId,
        whatsapp_connection_id: connId,
        archived_at: null,
        chat_type: "direct",
        chat_name: null,
        customers: { name: "Maria Silva", phone_number: "+5547991112222" },
        sellers: { name: "João" },
        whatsapp_connections: { phone_number: "+5547990001111" },
      },
      error: null,
    });
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ maybeSingle }),
      }),
    });

    const res = await GET(new Request(`https://app.example.com/api/conversations/${convId}/scope`), {
      params: Promise.resolve({ id: convId }),
    });
    expect(res.status).toBe(200);
    expect(fromMock).toHaveBeenCalledWith("conversations");
    expect(fromMock).not.toHaveBeenCalledWith("conversation_summaries");
    await expect(res.json()).resolves.toEqual({
      id: convId,
      whatsapp_connection_id: connId,
      archived_at: null,
      customer_name: "Maria Silva",
      customer_phone: "+5547991112222",
      seller_name: "João",
      connection_phone: "+5547990001111",
    });
  });
});
