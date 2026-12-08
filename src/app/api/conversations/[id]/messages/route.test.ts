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

function call(query: string, id = CONV_ID, headers: Record<string, string> = {}) {
  return GET(new NextRequest(`${SITE}/api/conversations/${id}/messages${query}`, { headers }), {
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

  it("exige o escopo da conexão para consultar somente a contagem", async () => {
    const response = await call("?countOnly=1");
    expect(response.status).toBe(400);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(getMessagesMock).not.toHaveBeenCalled();
  });

  it("retorna a contagem sob RLS e valida a conexão antes da consulta", async () => {
    const expectedConnection = "afa33516-72ea-46d9-8850-37eb3d1fa157";
    const maybeSingle = vi.fn().mockResolvedValue({ data: { id: CONV_ID }, error: null });
    const eqConnection = vi.fn().mockReturnValue({ maybeSingle });
    const eqConversation = vi.fn().mockReturnValue({ eq: eqConnection });
    const selectConversation = vi.fn().mockReturnValue({ eq: eqConversation });
    const eqMessage = vi.fn().mockResolvedValue({ count: 42, error: null });
    const selectMessages = vi.fn().mockReturnValue({ eq: eqMessage });
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "conversations") return { select: selectConversation };
      if (table === "messages") return { select: selectMessages };
      throw new Error(`Unexpected table: ${table}`);
    });
    createClientMock.mockResolvedValue(supabaseMock);

    const response = await call("?countOnly=1", CONV_ID, {
      "x-whatsapp-connection-id": expectedConnection,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 42 });
    expect(selectConversation).toHaveBeenCalledWith("id");
    expect(eqConversation).toHaveBeenCalledWith("id", CONV_ID);
    expect(eqConnection).toHaveBeenCalledWith("whatsapp_connection_id", expectedConnection);
    expect(selectMessages).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(eqMessage).toHaveBeenCalledWith("conversation_id", CONV_ID);
    expect(getMessagesMock).not.toHaveBeenCalled();
  });

  it("não retorna contagem quando a conversa não pertence à conexão informada", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const eqConnection = vi.fn().mockReturnValue({ maybeSingle });
    const eqConversation = vi.fn().mockReturnValue({ eq: eqConnection });
    const selectConversation = vi.fn().mockReturnValue({ eq: eqConversation });
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "conversations") return { select: selectConversation };
      throw new Error(`Unexpected table: ${table}`);
    });
    createClientMock.mockResolvedValue(supabaseMock);

    const response = await call("?countOnly=1", CONV_ID, {
      "x-whatsapp-connection-id": "afa33516-72ea-46d9-8850-37eb3d1fa157",
    });

    expect(response.status).toBe(409);
    expect(supabaseMock.from).not.toHaveBeenCalledWith("messages");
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
            chat_name: "Cliente Teste",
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
      if (fn === "authorize_message_reply_reference") {
        return Promise.resolve({
          error: null,
          data: {
            allowed: true,
            message_id: "cited-id",
            external_message_id: "3EB0C4F2A1B2C3D4E5F6",
            direction: "inbound",
            sender_jid: "5547996162733@s.whatsapp.net",
            message_type: "text",
            content: "Mensagem original do cliente",
            sender_name: "Cliente Teste",
            media_filename: null,
            media_mime_type: null,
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
    expect(payload).toEqual({ accepted: true, messageId: "outbound-1" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://service.example/send",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer test-token" }),
        body: JSON.stringify({
          connectionId: "afa33516-72ea-46d9-8850-37eb3d1fa157",
          phone: "+5547996162733",
          target: { jid: "5547996162733@s.whatsapp.net" },
          text: "Olá, tudo bem?",
          requestId: JSON.parse(fetchMock.mock.calls[0][1]!.body as string).requestId,
        }),
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string).requestId).toMatch(/^[0-9a-f-]{36}$/i);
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

  it("rejeita repliedToMessageId com formato inválido", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ text: "Olá", repliedToMessageId: "nao-uuid" }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("valida a citação via RPC e envia repliedToMessageId + quotedMessage ao serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, messageId: "msg-1" }), { status: 200 }),
    );
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({
        text: "Minha resposta",
        requestId: "11111111-1111-4111-8111-111111111111",
        repliedToMessageId: "22222222-2222-4222-8222-222222222222",
      }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(200);

    // RPC de validação da citação chamado com conversa + mensagem citada.
    const rpcCall = supabaseMock.rpc.mock.calls.find((c) => c[0] === "authorize_message_reply_reference");
    expect(rpcCall).toBeTruthy();
    expect(rpcCall?.[1]).toEqual({
      p_conversation_id: CONV_ID,
      p_replied_to_message_id: "22222222-2222-4222-8222-222222222222",
    });

    // Serviço recebe o repliedToMessageId e a quote canônica.
    const serviceCall = fetchMock.mock.calls[0];
    expect(serviceCall).toBeTruthy();
    const serviceUrl = serviceCall?.[0] as string;
    expect(serviceUrl).toBe("https://service.example/send");
    const serviceBody = JSON.parse((serviceCall?.[1] as RequestInit).body as string);
    expect(serviceBody.repliedToMessageId).toBe("22222222-2222-4222-8222-222222222222");
    expect(serviceBody.quotedMessage).toEqual({
      externalMessageId: "3EB0C4F2A1B2C3D4E5F6",
      fromMe: false,
      messageType: "text",
      content: "Mensagem original do cliente",
      senderJid: "5547996162733@s.whatsapp.net",
      mediaFilename: null,
      mediaMimeType: null,
    });
    fetchMock.mockRestore();
  });

  it("recusa citação cross-tenant com 422 e não chama o serviço", async () => {
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "authorize_message_reply_reference") {
        return Promise.resolve({
          error: { message: "cross_tenant_reply_reference" },
          data: null,
        });
      }
      if (fn === "send_outbound_target") {
        return Promise.resolve({
          error: null,
          data: {
            connection_id: "afa33516-72ea-46d9-8850-37eb3d1fa157",
            chat_type: "direct",
            target_jid: "5547996162733@s.whatsapp.net",
            phone: "+5547996162733",
            chat_name: "Cliente Teste",
          },
        });
      }
      return Promise.resolve({ error: null });
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({
        text: "Minha resposta",
        requestId: "11111111-1111-4111-8111-111111111111",
        repliedToMessageId: "22222222-2222-4222-8222-222222222222",
      }),
    });
    const response = await POST(request, { params: Promise.resolve({ id: CONV_ID }) });
    expect(response.status).toBe(422);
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
            chat_name: "Cliente Teste",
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
    // A2: o RPC send_outbound_target valida a org e recusa conversa alheia.
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "send_outbound_target") {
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
});
