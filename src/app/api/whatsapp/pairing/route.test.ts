import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { POST } from "./route";

const MAIN_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const SITE = "https://customer-conversations.example";

const supabase = { rpc: vi.fn() };

const VALID_CONSENT = {
  accountAuthorized: true,
  baileysAcknowledged: true,
};

function request(body: Record<string, unknown>) {
  const payload = "consent" in body ? body : { ...body, consent: VALID_CONSENT };
  return new NextRequest(`${SITE}/api/whatsapp/pairing`, {
    method: "POST",
    headers: { origin: SITE, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/whatsapp/pairing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example/";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = MAIN_ID;
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.rpc.mockResolvedValue({ data: { connection_id: SECOND_ID }, error: null });
  });

  it("bloqueia origem cross-site sem tocar no Supabase", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "Origem da solicitação não autorizada." }), { status: 403 }),
    });
    const response = await POST(
      new NextRequest(`${SITE}/api/whatsapp/pairing`, {
        method: "POST",
        headers: { origin: "https://attacker.example", "content-type": "application/json" },
        body: JSON.stringify({ phone: "4796162721" }),
      }),
    );
    expect(response.status).toBe(403);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("resolve a conexão pelo telefone e pareia em rota escopada por conexão", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ code: "ABCD-EFGH", expiresInSeconds: 60 }));

    const response = await POST(request({ phone: "+55 47 99220-9877", accountType: "business" }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({
      code: "ABCD-EFGH",
      expiresInSeconds: 60,
      connectionId: SECOND_ID,
      reused: false,
    });
    expect(supabase.rpc).toHaveBeenCalledWith("ensure_whatsapp_connection", {
      p_phone_number: "+5547992209877",
      p_account_type: "business",
    });
    expect(supabase.rpc).toHaveBeenCalledWith("record_legal_acceptance", {
      p_document_type: "whatsapp_connection_consent",
      p_document_version: "0.2-draft",
      p_acceptance_scope: "whatsapp_pairing",
      p_whatsapp_connection_id: SECOND_ID,
      p_metadata: {
        account_authorized: true,
        baileys_acknowledged: true,
        account_type: "business",
      },
    });
    // O registro do número principal jamais é usado para o segundo número.
    expect(supabase.rpc).not.toHaveBeenCalledWith("register_whatsapp_connection", expect.anything());
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://service.example/connections/${SECOND_ID}/pairing`,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ phone: "5547992209877" });
    fetchMock.mockRestore();
  });

  it("reutiliza exatamente a conexão selecionada, preservando o registro existente", async () => {
    supabase.rpc.mockResolvedValue({ data: { connection_id: SECOND_ID }, error: null });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ code: "1234-5678", expiresInSeconds: 60 }));

    const response = await POST(
      request({ phone: "5547992209877", accountType: "personal", connectionId: SECOND_ID }),
    );

    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("register_whatsapp_connection", {
      p_connection_id: SECOND_ID,
      p_phone_number: "+5547992209877",
      p_account_type: "personal",
    });
    expect(fetchMock.mock.calls[0]?.[0]).toContain(`/connections/${SECOND_ID}/pairing`);
    fetchMock.mockRestore();
  });

  it("repassa erro específico do serviço (sessão já registrada) com o código", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        {
          error: "Este número já possui uma sessão WhatsApp registrada.",
          code: "session_already_registered",
        },
        409,
      ),
    );

    const response = await POST(request({ phone: "5547992209877" }));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.code).toBe("session_already_registered");
    expect(payload.connectionId).toBe(SECOND_ID);
    expect(payload.error).toContain("sessão WhatsApp registrada");
    fetchMock.mockRestore();
  });

  it("informa serviço indisponível preservando a conexão registrada", async () => {
    // Forma real do undici: TypeError "fetch failed" com a causa errno em `cause`.
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      }),
    );

    const response = await POST(request({ phone: "5547992209877" }));
    const payload = await response.json();

    expect(response.status).toBe(502);
    expect(payload.connectionId).toBe(SECOND_ID);
    expect(payload.error).toContain("indisponível");
    // Issue #27: o código agora diferencia a causa de rede (recusa de conexão)
    // em vez de um único service_unreachable genérico.
    expect(payload.code).toBe("connection_refused");
    fetchMock.mockRestore();
  });

  it("mantém fallback para /pairing do serviço antigo na conexão padrão", async () => {
    supabase.rpc.mockResolvedValue({ data: { connection_id: MAIN_ID }, error: null });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ code: "LEGACY-CODE", expiresInSeconds: 60 }));

    const response = await POST(request({ phone: "4796162721" }));
    expect(response.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://service.example/connections/${MAIN_ID}/pairing`,
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("https://service.example/pairing");
    fetchMock.mockRestore();
  });

  it("rejeita telefone inválido antes de registrar", async () => {
    const response = await POST(request({ phone: "123" }));
    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("exige declarações explícitas de autorização e ciência sobre Baileys antes de registrar conexão", async () => {
    const missingConsent = await POST(request({ phone: "5547992209877", consent: undefined }));
    expect(missingConsent.status).toBe(400);
    expect((await missingConsent.json()).code).toBe("consent_required");

    const partialConsent = await POST(
      request({
        phone: "5547992209877",
        consent: { accountAuthorized: true, baileysAcknowledged: false },
      }),
    );
    expect(partialConsent.status).toBe(400);
    expect((await partialConsent.json()).code).toBe("consent_required");
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("traduz número já cadastrado em outra conexão", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "phone_already_registered" } });
    const response = await POST(request({ phone: "5547992209877" }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("já está cadastrado");
  });

  it("rejeita usuário sem permissão de admin (admin_required) com 403", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "admin_required" } });
    const response = await POST(request({ phone: "5547992209877" }));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("administradores");
  });

  it("bloqueia conexão de outra organização (connection_id_conflict) com 409", async () => {
    // A conexão selecionada pertence a outra organização: o RPC rejeita.
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "connection_id_conflict" } });
    const response = await POST(
      request({ phone: "5547992209877", connectionId: SECOND_ID }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("outro número");
  });

  it("bloqueia redistribuição de telefone de conexão existente (phone_reassignment_not_allowed)", async () => {
    supabase.rpc.mockResolvedValue({
      data: null,
      error: { message: "phone_reassignment_not_allowed" },
    });
    const response = await POST(
      request({ phone: "5547999999999", connectionId: SECOND_ID }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("outro número");
  });

  it("bloqueia pareamento e registro de aceite em conexão com exclusão definitiva em andamento (connection_deleting)", async () => {
    supabase.rpc.mockResolvedValue({
      data: null,
      error: { message: "connection_deleting" },
    });
    const response = await POST(
      request({ phone: "5547992209877", connectionId: SECOND_ID }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("exclusão definitiva");
  });

  it("rejeita telefone internacional inválido antes de registrar", async () => {
    // Número com + e menos de 10 dígitos: rejeitado pelo contrato E.164.
    const response = await POST(request({ phone: "+123456789" }));
    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("auto-recupera em 1 clique quando forceReset encontra connection_disabled em conexão secundária", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: "Desconectada", code: "connection_disabled" }, 409),
      )
      .mockResolvedValueOnce(jsonResponse({ accepted: true }, 202))
      .mockResolvedValueOnce(jsonResponse({ code: "FAST-1234", expiresInSeconds: 60 }, 200));

    const response = await POST(request({ phone: "47992209877", forceReset: true }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.code).toBe("FAST-1234");
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      `https://service.example/connections/${SECOND_ID}/pairing`,
      `https://service.example/connections/${SECOND_ID}/reconnect`,
      `https://service.example/connections/${SECOND_ID}/pairing`,
    ]);
    fetchMock.mockRestore();
  });

  it("nunca aciona /reset automático em sessão registrada desconectada (preserva session_already_registered)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(
        {
          error: "Este número já possui uma sessão WhatsApp registrada.",
          code: "session_already_registered",
        },
        409,
      ),
    );

    const response = await POST(request({ phone: "47992209877", forceReset: true }));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.code).toBe("session_already_registered");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://service.example/connections/${SECOND_ID}/pairing`,
    );
    fetchMock.mockRestore();
  });

  it("nunca encaminha forceReset nem auto-recuperação para a sessão principal (WHATSAPP_CONNECTION_ID)", async () => {
    supabase.rpc.mockResolvedValue({ data: { connection_id: MAIN_ID }, error: null });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(
        {
          error: "Este número já possui uma sessão WhatsApp registrada.",
          code: "session_already_registered",
        },
        409,
      ),
    );

    const response = await POST(request({ phone: "47996162721", forceReset: true }));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.code).toBe("session_already_registered");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      phone: "5547996162721",
    });
    fetchMock.mockRestore();
  });

  it("propaga erro HTTP de /reconnect quando a recuperação de connection_disabled falha", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: "Desconectada", code: "connection_disabled" }, 409),
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: "Serviço reiniciando.", code: "service_stopping" }, 503),
      );

    const response = await POST(request({ phone: "47992209877", forceReset: true }));
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload.code).toBe("service_stopping");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRestore();
  });
  it("salva o nome personalizado no banco antes de solicitar o pareamento", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "NAME-CODE", expiresInSeconds: 60 }),
    );

    const response = await POST(request({
      phone: "+55 47 99220-9877",
      accountType: "business",
      displayName: "Atendimento principal",
    }));

    expect(response.status).toBe(200);
    const calls = supabase.rpc.mock.calls.map(([name]) => name);
    expect(calls.indexOf("rename_whatsapp_connection")).toBeGreaterThan(calls.indexOf("ensure_whatsapp_connection"));
    expect(calls.indexOf("record_legal_acceptance")).toBeGreaterThan(calls.indexOf("rename_whatsapp_connection"));
    expect(supabase.rpc).toHaveBeenCalledWith("rename_whatsapp_connection", {
      p_connection_id: SECOND_ID,
      p_display_name: "Atendimento principal",
    });
    expect(fetchMock).toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("rejeita nome acima do limite antes de criar a conexão", async () => {
    const response = await POST(request({
      phone: "+55 47 99220-9877",
      displayName: "x".repeat(81),
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("invalid_connection_display_name");
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

});
