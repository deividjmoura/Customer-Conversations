import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, supabaseMock, storageDownloadMock } = vi.hoisted(() => {
  const download = vi.fn();
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
    storage: {
      from: vi.fn(() => ({ download })),
    },
  };
  return {
    createClientMock: vi.fn(),
    supabaseMock: supabase,
    storageDownloadMock: download,
  };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://customer-conversations.vercel.app" }));

import { POST } from "./route";

const SITE = "https://customer-conversations.vercel.app";
const SOURCE_CONV_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_CONV_ID = "22222222-2222-4222-8222-222222222222";
const SOURCE_MSG_ID = "33333333-3333-4333-8333-333333333333";
const TARGET_CONN_ID = "44444444-4444-4444-8444-444444444444";
const SOURCE_CONN_ID = "55555555-5555-4555-8555-555555555555";
const REQ_ID = "66666666-6666-4666-8666-666666666666";
const fetchMock = vi.fn();

function setupSupabase(role: "admin" | "seller" | null = "admin") {
  createClientMock.mockResolvedValue(supabaseMock);
  supabaseMock.auth.getUser.mockResolvedValue({
    data: { user: role ? { id: "user-1" } : null },
  });
  supabaseMock.from.mockReturnValue({
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: role ? { role } : null }),
      }),
    }),
  });
  supabaseMock.rpc.mockImplementation((fn: string) => {
    if (fn === "authorize_message_forward") {
      return Promise.resolve({
        data: [
          {
            source_message_id: SOURCE_MSG_ID,
            message_type: "text",
            content: "Mensagem importante para o cliente",
            media_storage_path: null,
            media_mime_type: null,
            media_filename: null,
            media_is_gif: false,
            target_connection_id: TARGET_CONN_ID,
            target_phone: "+5547999990002",
          },
        ],
        error: null,
      });
    }
    return Promise.resolve({ data: null, error: null });
  });
}

function makeForwardRequest(
  body: Record<string, unknown>,
  headers: Record<string, string> = { origin: SITE, "content-type": "application/json" },
  id = SOURCE_CONV_ID,
  messageId = SOURCE_MSG_ID,
) {
  return POST(
    new NextRequest(`${SITE}/api/conversations/${id}/messages/${messageId}/forward`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id, messageId }) },
  );
}

describe("POST /api/conversations/[id]/messages/[messageId]/forward", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    process.env.WHATSAPP_SERVICE_URL = "https://wa-service.internal";
    process.env.WHATSAPP_SERVICE_TOKEN = "secret-token";
    setupSupabase("admin");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "FWD-MSG-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejeita cross-origin (CSRF), não autenticado e perfil não-admin", async () => {
    const cross = await makeForwardRequest(
      { targetConversationId: TARGET_CONV_ID, requestId: REQ_ID },
      { origin: "https://attacker.example", "content-type": "application/json" },
    );
    expect(cross.status).toBe(403);

    setupSupabase(null);
    const unauth = await makeForwardRequest({ targetConversationId: TARGET_CONV_ID, requestId: REQ_ID });
    expect(unauth.status).toBe(401);

    setupSupabase("seller");
    const nonAdmin = await makeForwardRequest({ targetConversationId: TARGET_CONV_ID, requestId: REQ_ID });
    expect(nonAdmin.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bloqueia a própria conversa como destino antes de consultar a autorização", async () => {
    const response = await makeForwardRequest({
      targetConversationId: SOURCE_CONV_ID,
      requestId: REQ_ID,
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "Escolha outra conversa: esta é a conversa atual.",
    });
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("encaminha mensagem de texto validando escopo no banco e enviando requestId + isForwarded", async () => {
    const response = await makeForwardRequest({
      targetConversationId: TARGET_CONV_ID,
      requestId: REQ_ID,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accepted: true,
      messageId: "FWD-MSG-1",
      targetConversationId: TARGET_CONV_ID,
    });

    expect(supabaseMock.rpc).toHaveBeenCalledWith("authorize_message_forward", {
      p_source_conversation_id: SOURCE_CONV_ID,
      p_source_message_id: SOURCE_MSG_ID,
      p_target_conversation_id: TARGET_CONV_ID,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://wa-service.internal/connections/${TARGET_CONN_ID}/send`);
    expect(JSON.parse(String(init.body))).toEqual({
      phone: "+5547999990002",
      text: "Mensagem importante para o cliente",
      requestId: REQ_ID,
      isForwarded: true,
      forwardedFromMessageId: SOURCE_MSG_ID,
    });
  });

  it("encaminha mídia privada (imagem sem filename original) baixando via Storage RLS e sintetizando extensão segura", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "authorize_message_forward") {
        return Promise.resolve({
          data: [
            {
              source_message_id: SOURCE_MSG_ID,
              message_type: "image",
              content: "Foto do produto",
              media_storage_path: `${SOURCE_CONN_ID}/foto123.jpg`,
              media_mime_type: "image/jpeg",
              media_filename: null,
              media_is_gif: false,
              target_connection_id: TARGET_CONN_ID,
              target_phone: "+5547999990002",
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    storageDownloadMock.mockResolvedValue({
      data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }),
      error: null,
    });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ accepted: true, messageId: "FWD-MEDIA-1", mediaStored: true, duplicate: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const response = await makeForwardRequest({
      targetConversationId: TARGET_CONV_ID,
      requestId: REQ_ID,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accepted: true,
      messageId: "FWD-MEDIA-1",
      targetConversationId: TARGET_CONV_ID,
      mediaStored: true,
      duplicate: true,
    });

    expect(storageDownloadMock).toHaveBeenCalledWith(`${SOURCE_CONN_ID}/foto123.jpg`);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://wa-service.internal/connections/${TARGET_CONN_ID}/send-media`);
    const body = JSON.parse(String(init.body));
    expect(body.filename).toBe("encaminhado.jpg");
    expect(body.mimeType).toBe("image/jpeg");
    expect(body.caption).toBe("Foto do produto");
    expect(body.isForwarded).toBe(true);
    expect(body.forwardedFromMessageId).toBe(SOURCE_MSG_ID);
    expect(body.requestId).toBe(REQ_ID);
  });

  it("mapeia bloqueios cross-tenant, conexão desconectada, grupo e mídia pendente para códigos HTTP explícitos", async () => {
    const cases: Array<[string, number]> = [
      ["source_message_not_found", 404],
      ["target_conversation_not_found", 404],
      ["target_chat_not_supported", 422],
      ["target_chat_unsupported", 422],
      ["unsupported_forward_type", 422],
      ["target_connection_not_connected", 409],
      ["target_connection_inactive", 409],
      ["source_media_not_ready", 409],
      ["source_media_unavailable", 409],
      ["same_conversation_forward", 422],
      ["empty_forward_message", 422],
      ["customer_not_found", 422],
      ["conversation_not_found", 404],
      ["Could not find the function public.authorize_message_forward", 503],
    ];
    for (const [rpcError, expectedStatus] of cases) {
      supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: rpcError } });
      const res = await makeForwardRequest({
        targetConversationId: TARGET_CONV_ID,
        requestId: REQ_ID,
      });
      expect(res.status).toBe(expectedStatus);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
