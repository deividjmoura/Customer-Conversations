import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
  };
  return {
    createClientMock: vi.fn(),
    supabaseMock: supabase,
  };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://customer-conversations.vercel.app" }));

import { POST } from "./route";

const SITE = "https://customer-conversations.vercel.app";
const CONV_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REQ_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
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
    if (fn === "send_outbound_message") {
      return Promise.resolve({
        data: { connection_id: CONN_ID, phone: "+5547999990001" },
        error: null,
      });
    }
    return Promise.resolve({ data: null, error: null });
  });
}

function makeMultipartRequest(
  fields: Record<string, string | File>,
  headers: Record<string, string> = { origin: SITE },
  id = CONV_ID,
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value);
  }
  return POST(
    new NextRequest(`${SITE}/api/conversations/${id}/media`, {
      method: "POST",
      headers,
      body: form,
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/conversations/[id]/media", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    process.env.WHATSAPP_SERVICE_URL = "https://wa-service.internal";
    process.env.WHATSAPP_SERVICE_TOKEN = "secret-token";
    setupSupabase("admin");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "OUT-MEDIA-1", mediaStored: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejeita cross-origin (CSRF), usuário não autenticado e perfil não-admin", async () => {
    const cross = await makeMultipartRequest(
      {
        file: new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" }),
        requestId: REQ_ID,
      },
      { origin: "https://evil.example" },
    );
    expect(cross.status).toBe(403);

    setupSupabase(null);
    const unauth = await makeMultipartRequest({
      file: new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" }),
      requestId: REQ_ID,
    });
    expect(unauth.status).toBe(401);

    setupSupabase("seller");
    const nonAdmin = await makeMultipartRequest({
      file: new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" }),
      requestId: REQ_ID,
    });
    expect(nonAdmin.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejeita MIME perigoso (HTML) e nota de voz com formato incompatível", async () => {
    const html = await makeMultipartRequest({
      file: new File(["<html></html>"], "page.html", { type: "text/html" }),
      requestId: REQ_ID,
    });
    expect(html.status).toBe(415);

    const badVoice = await makeMultipartRequest({
      file: new File(["ID3"], "audio.mp3", { type: "audio/mpeg" }),
      ptt: "true",
      requestId: REQ_ID,
    });
    expect(badVoice.status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("autoriza via send_outbound_message e encaminha anexo com requestId ao whatsapp-service", async () => {
    const response = await makeMultipartRequest({
      file: new File(["%PDF-1.7\nproposta"], "proposta.pdf", { type: "application/pdf" }),
      caption: "Segue proposta",
      requestId: REQ_ID,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accepted: true,
      messageId: "OUT-MEDIA-1",
      mediaStored: true,
    });

    expect(supabaseMock.rpc).toHaveBeenCalledWith("send_outbound_message", {
      p_conversation_id: CONV_ID,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://wa-service.internal/connections/${CONN_ID}/send-media`);
    const sent = JSON.parse(String(init.body));
    expect(sent.phone).toBe("+5547999990001");
    expect(sent.mimeType).toBe("application/pdf");
    expect(sent.filename).toBe("proposta.pdf");
    expect(sent.caption).toBe("Segue proposta");
    expect(sent.requestId).toBe(REQ_ID);
  });

  it("mapeia erro cross-tenant (conversation_not_found -> 404) e grupo/sem telefone (customer_not_found -> 422)", async () => {
    supabaseMock.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "conversation_not_found" },
    });
    const missing = await makeMultipartRequest({
      file: new File(["%PDF-1.7"], "proposta.pdf", { type: "application/pdf" }),
      requestId: REQ_ID,
    });
    expect(missing.status).toBe(404);

    supabaseMock.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "customer_not_found" },
    });
    const groupOrInvalidPhone = await makeMultipartRequest({
      file: new File(["%PDF-1.7"], "proposta.pdf", { type: "application/pdf" }),
      requestId: REQ_ID,
    });
    expect(groupOrInvalidPhone.status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("corta stream multipart acima do limite real mesmo com Content-Length ausente ou forjado", async () => {
    const chunkSize = 5 * 1024 * 1024;
    let chunksSent = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksSent >= 6) {
          controller.close();
          return;
        }
        chunksSent += 1;
        controller.enqueue(new Uint8Array(chunkSize));
      },
    });

    const rawReq = new Request(`${SITE}/api/conversations/${CONV_ID}/media`, {
      method: "POST",
      headers: {
        origin: SITE,
        "content-type": "multipart/form-data; boundary=---fake",
        "content-length": "128",
      },
      body: hugeStream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const response = await POST(new NextRequest(rawReq), {
      params: Promise.resolve({ id: CONV_ID }),
    });
    expect(response.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("autoriza envio de mídia para grupo (@g.us) via send_outbound_target e propaga outcomeState=unknown", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          data: {
            connection_id: CONN_ID,
            chat_type: "group",
            target_jid: "120363044444444444@g.us",
            phone: null,
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const okRes = await makeMultipartRequest({
      file: new File(["%PDF-1.7\ngrupo"], "relatorio.pdf", { type: "application/pdf" }),
      caption: "Relatório do grupo",
      requestId: REQ_ID,
    });
    expect(okRes.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const sent = JSON.parse(String(init.body));
    expect(sent.target).toEqual({ jid: "120363044444444444@g.us" });
    expect(sent.phone).toBeUndefined();

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Envio pendente de confirmação.",
          code: "send_media_failed",
          outcomeState: "unknown",
        }),
        { status: 502, headers: { "content-type": "application/json" } },
      ),
    );
    const unknownRes = await makeMultipartRequest({
      file: new File(["%PDF-1.7\ngrupo"], "relatorio.pdf", { type: "application/pdf" }),
      requestId: REQ_ID,
    });
    expect(unknownRes.status).toBe(502);
    expect(await unknownRes.json()).toEqual({
      error: "Envio pendente de confirmação.",
      code: "send_media_failed",
      outcomeState: "unknown",
    });
  });
});

