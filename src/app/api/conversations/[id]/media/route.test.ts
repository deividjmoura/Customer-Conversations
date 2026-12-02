import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
  };
  return { createClientMock: vi.fn(), supabaseMock: supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

import { POST } from "./route";

const SITE = "https://customer-conversations.example";
const CONV_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONNECTION_ID = "afa33516-72ea-46d9-8850-37eb3d1fa157";
const REQUEST_ID = "b1e2a3c4-d5f6-4789-8123-456789abcdef";

function requestWith(form: FormData, id = CONV_ID) {
  return new NextRequest(`${SITE}/api/conversations/${id}/media`, {
    method: "POST",
    headers: { origin: SITE },
    body: form,
  });
}

describe("POST /api/conversations/[id]/media", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example/";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } } });
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { role: "admin" } }) }) }) };
      }
      throw new Error(`Unexpected table: ${table}`);
    });
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_message") {
        return Promise.resolve({
          data: { connection_id: CONNECTION_ID, phone: "+5547996162733" },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("rejects cross-site upload before reading Supabase", async () => {
    const form = new FormData();
    form.set("requestId", REQUEST_ID);
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/media`, {
      method: "POST",
      headers: { origin: "https://attacker.example" },
      body: form,
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("rejects invalid conversation and idempotency identifiers", async () => {
    const invalidConversation = await POST(requestWith(new FormData(), "not-a-uuid"), {
      params: Promise.resolve({ id: "not-a-uuid" }),
    });
    expect(invalidConversation.status).toBe(400);
    expect(createClientMock).not.toHaveBeenCalled();

    const form = new FormData();
    form.set("file", new File([Buffer.from("%PDF-1.7")], "contract.pdf", { type: "application/pdf" }));
    form.set("requestId", "not-a-uuid");
    const invalidRequestId = await POST(requestWith(form), { params: Promise.resolve({ id: CONV_ID }) });
    expect(invalidRequestId.status).toBe(400);
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it("authorizes the conversation and forwards the selected connection with upload data", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-media-1", mediaStored: true }), { status: 200 }),
    );
    const pdf = Buffer.from("%PDF-1.7");
    const form = new FormData();
    form.set("file", new File([pdf], "contract.pdf", { type: "application/pdf" }));
    form.set("caption", "Segue o contrato");
    form.set("requestId", REQUEST_ID);
    const response = await POST(requestWith(form), { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({
      accepted: true,
      messageId: "outbound-media-1",
      mediaStored: true,
      warning: null,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://service.example/connections/${CONNECTION_ID}/send-media`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer test-token" }),
        body: JSON.stringify({
          phone: "+5547996162733",
          base64: pdf.toString("base64"),
          mimeType: "application/pdf",
          filename: "contract.pdf",
          caption: "Segue o contrato",
          ptt: false,
          requestId: REQUEST_ID,
        }),
      }),
    );
    expect(supabaseMock.rpc).toHaveBeenCalledWith("send_outbound_message", { p_conversation_id: CONV_ID });
    fetchMock.mockRestore();
  });

  it("does not forward an upload when the signed-in user is not an admin", async () => {
    supabaseMock.from.mockImplementation(() => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: { role: "seller" } }) }) }),
    }));
    const form = new FormData();
    form.set("file", new File([Buffer.from("%PDF-1.7")], "contract.pdf", { type: "application/pdf" }));
    form.set("requestId", REQUEST_ID);
    const response = await POST(requestWith(form), { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(403);
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });
});
