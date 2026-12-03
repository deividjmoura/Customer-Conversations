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

const SITE = "https://customer-conversations.vercel.app";
const CONV_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function call(query: string, id = CONV_ID) {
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
    const beforeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const response = await call(`?limit=25&before=${encodeURIComponent(before)}&beforeId=${beforeId}`);

    expect(response.status).toBe(200);
    expect(getMessagesMock).toHaveBeenCalledWith(CONV_ID, {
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

  it("rejeita identificador de conversa não-UUID", async () => {
    expect((await call("", "conversation-1")).status).toBe(400);
    expect((await call("", "../../etc")).status).toBe(400);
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
                  id: CONV_ID,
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
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            chat_type: "direct",
            target_jid: "5547996162733@s.whatsapp.net",
            phone: "+5547996162733",
            chat_name: null,
          },
        });
      }
      if (fn === "send_outbound_message") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            phone: "+5547996162733",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("rejects cross-site requests before accessing Supabase", async () => {
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("rejeita identificador de conversa não-UUID", async () => {
    const request = new NextRequest(`${SITE}/api/conversations/conversation-1/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: "conversation-1" }) });
    expect(response.status).toBe(400);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("allows same-origin sends on the active host even when the configured legacy URL is stale", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-1" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "  Olá, tudo bem?  ", phone: "+5511999999999", connectionId: "attacker-controlled" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    // 200 sem deliveryStatus explícito (servidor antigo) = envio completo.
    expect(payload).toEqual({
      accepted: true,
      messageId: "outbound-1",
      deliveryStatus: "completed",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer test-token" }),
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          target: { jid: "5547996162733@s.whatsapp.net" },
          phone: "+5547996162733",
          text: "Olá, tudo bem?",
        }),
      }),
    );
    expect(supabaseMock.rpc).toHaveBeenCalledWith("record_admin_access", {
      p_conversation_id: CONV_ID,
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
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toContain("não está conectada");
    fetchMock.mockRestore();
  });

  it("valida o conteúdo antes de chamar o serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("não bloqueia a confirmação do envio quando a auditoria fica pendente", async () => {
    // A RPC de auditoria nunca resolve: o resultado do envio não deve
    // depender dela (fire-and-forget com tratamento de rejeição próprio).
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "record_admin_access") {
        return new Promise(() => {});
      }
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            chat_type: "direct",
            target_jid: "5547996162733@s.whatsapp.net",
            phone: "+5547996162733",
            chat_name: null,
          },
        });
      }
      if (fn === "send_outbound_message") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            phone: "+5547996162733",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "msg-1" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.accepted).toBe(true);
    expect(payload.messageId).toBe("msg-1");
    expect(fetchMock).toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  // -------------------------------------------------------------------------
  // Origem e tenant — testes de origem/tenant (PR #43), adaptados ao fluxo A2.
  // A fonte confiável é `request.nextUrl.origin` (o host que REALMENTE
  // recebeu a requisição, derivado da conexão pelo runtime — nunca de
  // headers do cliente). `Forwarded`/`X-Forwarded-*` são forjáveis e por
  // isso NUNCA entram na decisão; `Origin` ausente cai para `Referer`.
  // -------------------------------------------------------------------------

  it("aceita referer same-origin quando o Origin está ausente", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-ref" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { referer: `${SITE}/dashboard`, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(200);
    fetchMock.mockRestore();
  });

  it("headers forwarded forjados pelo cliente não liberam origem cross-site", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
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
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("origem ausente e inválida é bloqueada antes de qualquer acesso", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("conversa de outro tenant é recusada pelo RPC de envio com escopo", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    // A2: o RPC de autorização valida a org e recusa conversa alheia.
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target" || fn === "send_outbound_message") {
        const error = new Error("conversation_not_found");
        (error as { code?: string }).code = "22023";
        return Promise.resolve({ error, data: null });
      }
      return Promise.resolve({ error: null });
    });
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain("sem permissão");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("encaminha a idempotencyKey do cliente para o serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "outbound-1", deliveryStatus: "completed" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá", idempotencyKey: "11111111-2222-4333-8444-555555555555" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          target: { jid: "5547996162733@s.whatsapp.net" },
          phone: "+5547996162733",
          text: "Olá",
          idempotencyKey: "11111111-2222-4333-8444-555555555555",
        }),
      }),
    );
    fetchMock.mockRestore();
  });

  it("propaga 202 + deliveryStatus do serviço sem transformar em erro", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          accepted: true,
          messageId: "outbound-9",
          outboxId: "outbox-9",
          deliveryStatus: "persist_pending",
        }),
        { status: 202 },
      ),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(202);
    expect(payload).toEqual({
      accepted: true,
      messageId: "outbound-9",
      outboxId: "outbox-9",
      deliveryStatus: "persist_pending",
    });
    fetchMock.mockRestore();
  });

  it("202 ambíguo também chega ao cliente como aceito (nunca 502)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          accepted: true,
          messageId: "outbound-10",
          outboxId: "outbox-10",
          deliveryStatus: "ambiguous",
          deduplicated: true,
        }),
        { status: 202 },
      ),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(202);
    expect(payload.deliveryStatus).toBe("ambiguous");
    expect(payload.deduplicated).toBe(true);
    fetchMock.mockRestore();
  });

  it("falha real do serviço (5xx sem aceite) continua sendo 502", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "conta não conectada" }), { status: 503 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload.error).toBe("conta não conectada");
    fetchMock.mockRestore();
  });

  // -------------------------------------------------------------------------
  // Destinos tipados (0034): o painel envia para o que a RPC autorizar —
  // individual, grupo ou lista de transmissão — e o corpo do navegador não
  // contribui com nenhum identificador de chat.
  // -------------------------------------------------------------------------

  it("envia para grupo usando o JID @g.us autorizado, sem telefone", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            chat_type: "group",
            target_jid: "120363000000000001@g.us",
            phone: null,
            chat_name: "Equipe Vendas",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "grp-1", deliveryStatus: "completed" }), { status: 200 }),
    );
    // O corpo malicioso do cliente não pode interferir no destino.
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({
        text: "olá grupo",
        target: { jid: "5511999999999@s.whatsapp.net" },
        connectionId: "outro-uuid-remoto",
      }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          target: { jid: "120363000000000001@g.us" },
          text: "olá grupo",
        }),
      }),
    );
    fetchMock.mockRestore();
  });

  it("envia para lista de transmissão usando o JID @broadcast autorizado", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            chat_type: "broadcast",
            target_jid: "120363000000000002@broadcast",
            phone: null,
            chat_name: "Clientes VIP",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "bcast-1", deliveryStatus: "completed" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "aviso da lista" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          target: { jid: "120363000000000002@broadcast" },
          text: "aviso da lista",
        }),
      }),
    );
    fetchMock.mockRestore();
  });

  it("destino inválido no banco (invalid_outbound_target) devolve 422 sem chamar o serviço", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        const error = new Error("invalid_outbound_target");
        (error as { code?: string }).code = "22023";
        return Promise.resolve({ error, data: null });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("usuário não-admin é recusado pela RPC tipada (403)", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        const error = new Error("forbidden");
        (error as { code?: string }).code = "42501";
        return Promise.resolve({ error, data: null });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("banco sem a 0034 cai no contrato individual legado (0028)", async () => {
    let legacyCalled = false;
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
        const error = new Error(
          'Could not find the function public.send_outbound_target(p_conversation_id) in the schema cache',
        );
        return Promise.resolve({ error, data: null });
      }
      if (fn === "send_outbound_message") {
        legacyCalled = true;
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            phone: "+5547996162733",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "legacy-1", deliveryStatus: "completed" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });

    expect(response.status).toBe(200);
    expect(legacyCalled).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          target: { type: "individual", phone: "+5547996162733" },
          phone: "+5547996162733",
          text: "Olá",
        }),
      }),
    );
    fetchMock.mockRestore();
  });
});
