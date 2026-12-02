import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
  };
  return { createClientMock: vi.fn(), supabaseMock: supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://customer-conversations.vercel.app" }));

import { NextRequest } from "next/server";
import { POST } from "./route";

describe("POST /api/conversations/[id]/messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } } });
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({ single: async () => ({ data: { role: "admin" } }) }),
          }),
        };
      }
      if (table === "conversations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "conversation-1",
                  customer_id: "customer-1",
                  whatsapp_connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "customers") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { phone_number: "+5547996162733" },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });
    supabaseMock.rpc.mockResolvedValue({ error: null });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("rejects cross-site requests before accessing Supabase", async () => {
    const request = new NextRequest("https://customer-conversations.vercel.app/api/conversations/conversation-1/messages", {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("sends to the customer phone and connection loaded from the authorized conversation", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-1" }), { status: 200 }),
    );
    const request = new NextRequest("https://customer-conversations.vercel.app/api/conversations/conversation-1/messages", {
      method: "POST",
      headers: { origin: "https://customer-conversations.vercel.app", "content-type": "application/json" },
      body: JSON.stringify({ text: "  Olá, tudo bem?  ", phone: "+5511999999999", connectionId: "attacker-controlled" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ accepted: true, messageId: "outbound-1" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer test-token" }),
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          phone: "+5547996162733",
          text: "Olá, tudo bem?",
        }),
      }),
    );
    expect(supabaseMock.rpc).toHaveBeenCalledWith("record_admin_access", {
      p_conversation_id: "conversation-1",
      p_action: "send_message",
    });
    fetchMock.mockRestore();
  });
});
