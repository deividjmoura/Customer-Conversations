import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getMessagesMock, createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
  };
  return {
    getMessagesMock: vi.fn(),
    createClientMock: vi.fn(),
    supabaseMock: supabase,
  };
});

vi.mock("@/lib/data/conversations", () => ({ getConversationMessages: getMessagesMock }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://legacy.example.com" }));

import { GET, POST } from "./route";

const SITE = "https://app.example.com";

function call(query: string, id = "conversation-1") {
  return GET(new NextRequest(`${SITE}/api/conversations/${id}/messages${query}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/conversations/[id]/messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getMessagesMock.mockResolvedValue({
      messages: [],
      hasMore: false,
      nextBefore: null,
      nextBeforeId: null,
      error: null,
    });
  });

  it("repassa cursor e limite para a consulta paginada", async () => {
    const before = "2026-01-02T10:00:00.000Z";
    const beforeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const response = await call(`?limit=25&before=${encodeURIComponent(before)}&beforeId=${beforeId}`);

    expect(response.status).toBe(200);
    expect(getMessagesMock).toHaveBeenCalledWith("conversation-1", {
      limit: 25,
      before,
      beforeId,
    });
  });

  it("rejeita limite e cursor inválidos", async () => {
    expect((await call("?limit=0")).status).toBe(400);
    expect((await call("?limit=abc")).status).toBe(400);
    expect((await call("?before=ontem")).status).toBe(400);
    expect(getMessagesMock).not.toHaveBeenCalled();
  });

  it("retorna 404 quando a conversa não existe", async () => {
    getMessagesMock.mockResolvedValue({
      messages: [],
      hasMore: false,
      nextBefore: null,
      nextBeforeId: null,
      error: "Conversa não encontrada.",
    });
    expect((await call("")).status).toBe(404);
  });

  it("devolve metadados de paginação", async () => {
    getMessagesMock.mockResolvedValue({
      messages: [{ id: "m1" }],
      hasMore: true,
      nextBefore: "2026-01-01T00:00:00.000Z",
      nextBeforeId: "m1",
      error: null,
    });
    const response = await call("");
    expect(await response.json()).toEqual({
      messages: [{ id: "m1" }],
      hasMore: true,
      nextBefore: "2026-01-01T00:00:00.000Z",
      nextBeforeId: "m1",
    });
  });
});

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
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("allows same-origin sends on the active host even when the configured legacy URL is stale", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-1" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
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

  it("repassa o erro específico do serviço sem substituir por mensagem genérica", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ error: "A conta WhatsApp selecionada não está conectada e verificada." }),
        { status: 409 },
      ),
    );
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toContain("não está conectada");
    fetchMock.mockRestore();
  });

  it("valida o conteúdo antes de chamar o serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  // -------------------------------------------------------------------
  // Origem e tenant — integração do trabalho da PR #13 (6f70ab1):
  // a fonte confiável é `request.nextUrl.origin` (o host que REALMENTE
  // recebeu a requisição, derivado da conexão pelo runtime — nunca de
  // headers do cliente). `Forwarded`/`X-Forwarded-*` são forjáveis e por
  // isso NUNCA entram na decisão; `Origin` ausente cai para `Referer`
  // (mesma política do restante das rotas administrativas).
  // -------------------------------------------------------------------

  it("aceita referer same-origin quando o Origin está ausente", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-ref" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { referer: `${SITE}/dashboard`, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });

    expect(response.status).toBe(200);
    fetchMock.mockRestore();
  });

  it("headers forwarded forjados pelo cliente não liberam origem cross-site", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: {
        origin: "https://attacker.example",
        // Forjados: tentativa de fazer o backend acreditar que o pedido
        // chegou por HTTPS no domínio público. A rota os ignora.
        forwarded: "for=10.0.0.1;host=app.example.com;proto=https",
        "x-forwarded-host": SITE.replace("https://", ""),
        "x-forwarded-proto": "https",
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("origem ausente e inválida é bloqueada antes de qualquer acesso", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });

    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("conversa de outro tenant é invisível (RLS devolve null) e o envio é recusado", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({ single: async () => ({ data: { role: "admin" } }) }),
          }),
        };
      }
      // RLS: conversa de outra organização não aparece para o cliente.
      if (table === "conversations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain("sem permissão");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });
});
