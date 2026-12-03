import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock, adminFactory } = vi.hoisted(() => ({ guardMock: vi.fn(), adminFactory: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: adminFactory }));

import { GET, POST } from "./route";

const MAIN_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const PHONE = "+5547992209877";
const SITE = "https://customer-conversations.example";

type RpcResult = { data: unknown; error: { message: string; details?: string | null } | null };

let rpcResults: Record<string, RpcResult>;
let adminResults: Record<string, RpcResult>;
let auditRow: { connection_id: string; purged_at: string | null } | null;
/** Cliente do USUÁRIO (RLS): só leitura/preflight. Nunca chama a RPC de solicitação. */
const supabase = {
  rpc: vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    void _args;
    if (name === "request_whatsapp_connection_purge") {
      // Espelha o banco: authenticated não tem EXECUTE.
      return { data: null, error: { message: "permission denied for function request_whatsapp_connection_purge" } };
    }
    return rpcResults[name] ?? { data: null, error: { message: "unexpected_rpc" } };
  }),
  from: vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({ data: auditRow, error: null })),
      })),
    })),
  })),
};
/** Cliente ADMINISTRATIVO (service_role), criado só no servidor. */
const adminClient = {
  rpc: vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    void _args;
    return adminResults[name] ?? { data: null, error: { message: "unexpected_admin_rpc" } };
  }),
};

function adminRequestCalls() {
  return adminClient.rpc.mock.calls.filter(([name]) => name === "request_whatsapp_connection_purge");
}

function userRequestCalls() {
  return supabase.rpc.mock.calls.filter(([name]) => name === "request_whatsapp_connection_purge");
}

function post(id = SECOND_ID, body: unknown = { expectedPhone: PHONE, acknowledgeIrreversible: true }) {
  return POST(
    new NextRequest(`${SITE}/api/whatsapp/connections/${id}/purge`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function get(id = SECOND_ID) {
  return GET(
    new NextRequest(`${SITE}/api/whatsapp/connections/${id}/purge`, { method: "GET", headers: { origin: SITE } }),
    { params: Promise.resolve({ id }) },
  );
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

/** Serviço Baileys simulado: status (sonda) e purge, por URL. */
function mockService(purge: () => Response | Promise<Response>, status: () => Response | Promise<Response> = () => jsonResponse({ connected: false })) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/status")) return status();
    if (url.endsWith("/purge")) return purge();
    throw new Error(`unexpected fetch ${url}`);
  });
}

function purgeCalls(fetchMock: ReturnType<typeof mockService>) {
  return fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/purge"));
}

const COMPLETE = {
  ok: true,
  complete: true,
  connectionId: SECOND_ID,
  alreadyDeleted: false,
  layers: {
    session: { status: "ok" },
    storage: { status: "ok", deletedObjects: 3, remaining: 0 },
    database: { status: "ok", deleted: { messages: 12, conversations: 2, connection: 1 } },
    verification: { status: "ok" },
  },
};

describe("/api/whatsapp/connections/[id]/purge", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = MAIN_ID;
    auditRow = null;
    adminResults = {
      request_whatsapp_connection_purge: {
        data: { connection_id: SECOND_ID, state: "deleting", already_requested: false, deletion_requested_at: "2026-12-03T10:00:00Z" },
        error: null,
      },
    };
    adminFactory.mockReturnValue(adminClient);
    rpcResults = {
      get_whatsapp_connection_purge_preflight: {
        data: {
          connection_id: SECOND_ID,
          phone_number: PHONE,
          deletion_requested_at: null,
          report: { conversations: 2, messages: 12, storage_objects: 3, customers_linked: 2, blockers: [] },
        },
        error: null,
      },
    };
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
  });

  it("exclui conexão com conversas e mídias e só declara sucesso com todas as camadas confirmadas", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ ok: true, complete: true, connectionId: SECOND_ID });
    // Org/admin conferidos sob RLS com o cliente do usuário...
    expect(supabase.rpc).toHaveBeenCalledWith("get_whatsapp_connection_purge_preflight", { p_connection_id: SECOND_ID });
    // ...e a marca feita SÓ pelo cliente administrativo, com argumentos do servidor.
    expect(userRequestCalls()).toHaveLength(0);
    expect(adminRequestCalls()).toEqual([
      [
        "request_whatsapp_connection_purge",
        { p_connection_id: SECOND_ID, p_expected_phone: PHONE, p_requested_by: "admin-1", p_primary_connection_id: MAIN_ID },
      ],
    ]);
    const calls = purgeCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toBe(`https://service.example/connections/${SECOND_ID}/purge`);
    expect(calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ expectedPhone: PHONE, confirm: true });
  });

  it("normaliza o número digitado com máscara, mas nunca completa DDI", async () => {
    mockService(() => jsonResponse(COMPLETE));
    const response = await post(SECOND_ID, { expectedPhone: "+55 (47) 99220-9877", acknowledgeIrreversible: true });
    expect(response.status).toBe(200);
    expect(adminRequestCalls()[0][1]).toMatchObject({ p_expected_phone: PHONE });
  });

  it("ignora qualquer principal/solicitante enviado pelo navegador", async () => {
    mockService(() => jsonResponse(COMPLETE));
    const response = await post(SECOND_ID, {
      expectedPhone: PHONE,
      acknowledgeIrreversible: true,
      primaryConnectionId: SECOND_ID,
      p_primary_connection_id: SECOND_ID,
      requestedBy: "attacker",
      p_requested_by: "attacker",
    });
    expect(response.status).toBe(200);
    expect(adminRequestCalls()[0][1]).toEqual({
      p_connection_id: SECOND_ID,
      p_expected_phone: PHONE,
      p_requested_by: "admin-1",
      p_primary_connection_id: MAIN_ID,
    });
  });

  it("navegador tentando a principal com outra 'principal' no corpo continua bloqueado", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post(MAIN_ID, { expectedPhone: PHONE, acknowledgeIrreversible: true, primaryConnectionId: SECOND_ID });
    expect(response.status).toBe(409);
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("número incorreto: recusado antes do cliente administrativo e do serviço", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post(SECOND_ID, { expectedPhone: "+5547999999999", acknowledgeIrreversible: true });
    const payload = await response.json();
    expect(response.status).toBe(400);
    expect(payload.code).toBe("phone_confirmation_mismatch");
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("número divergente detectado pelo banco também é recusado (revalidação na RPC)", async () => {
    adminResults.request_whatsapp_connection_purge = { data: null, error: { message: "phone_confirmation_mismatch" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(400);
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("número em formato inválido é recusado antes de contatar banco ou serviço", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post(SECOND_ID, { expectedPhone: "47", acknowledgeIrreversible: true });
    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exige a segunda confirmação explícita (acknowledgeIrreversible)", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    for (const body of [{ expectedPhone: PHONE }, { expectedPhone: PHONE, acknowledgeIrreversible: "true" }]) {
      const response = await post(SECOND_ID, body);
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe("purge_confirmation_required");
    }
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("usuário não administrador é recusado sem tocar no banco ou no serviço", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "Somente administradores podem gerenciar as conexões do WhatsApp." }), { status: 403 }),
    });
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(403);
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("usuário não administrador barrado pelo preflight sob RLS nunca chega ao cliente administrativo", async () => {
    rpcResults.get_whatsapp_connection_purge_preflight = { data: null, error: { message: "admin_required" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(403);
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("papel rebaixado entre a guarda e a RPC: o banco recusa (admin_required)", async () => {
    adminResults.request_whatsapp_connection_purge = { data: null, error: { message: "admin_required" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(403);
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("conexão de outra organização: 404 sob RLS, sem cliente administrativo nem purga", async () => {
    rpcResults.get_whatsapp_connection_purge_preflight = { data: null, error: { message: "connection_not_found" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(404);
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("organização trocada entre o preflight e a RPC: o banco recusa (connection_not_found)", async () => {
    adminResults.request_whatsapp_connection_purge = { data: null, error: { message: "connection_not_found" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(404);
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("principal registrada no banco é recusada mesmo se o servidor estiver com outra configuração", async () => {
    rpcResults.get_whatsapp_connection_purge_preflight = { data: null, error: { message: "primary_connection_protected" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("primary_connection_protected");
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("RPC administrativa recusando a principal vira 409 e nada é purgado", async () => {
    adminResults.request_whatsapp_connection_purge = { data: null, error: { message: "primary_connection_protected" } };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(409);
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("sem SUPABASE_SERVICE_ROLE_KEY no servidor: 503 e nada é marcado", async () => {
    adminFactory.mockReturnValue(null);
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("purge_admin_unavailable");
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("conexão principal é bloqueada antes de qualquer banco ou serviço", async () => {
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post(MAIN_ID);
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("primary_connection_protected");
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(supabase.from).not.toHaveBeenCalled();
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem WHATSAPP_CONNECTION_ID configurado a exclusão falha fechada", async () => {
    delete process.env.WHATSAPP_CONNECTION_ID;
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(adminFactory).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mensagens sem origin_connection_id bloqueiam com explicação e nada é apagado", async () => {
    adminResults.request_whatsapp_connection_purge = {
      data: null,
      error: {
        message: "purge_blocked",
        details: JSON.stringify({ messages: 40, unattributed_messages: 7, blockers: ["unattributed_history"] }),
      },
    };
    const fetchMock = mockService(() => jsonResponse(COMPLETE));
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(409);
    expect(payload.code).toBe("purge_blocked");
    expect(payload.blockers).toEqual(["unattributed_history"]);
    expect(payload.explanations[0]).toContain("origin_connection_id");
    expect(payload.report.unattributed_messages).toBe(7);
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("serviço Baileys indisponível antes da marca: nada é alterado", async () => {
    const fetchMock = mockService(
      () => jsonResponse(COMPLETE),
      () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); },
    );
    const response = await post();
    expect(response.status).toBe(503);
    expect(adminFactory).not.toHaveBeenCalled();
    expect(purgeCalls(fetchMock)).toHaveLength(0);
  });

  it("falha do serviço durante a purga: resposta parcial, conexão continua bloqueada e retry é seguro", async () => {
    mockService(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); });
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(502);
    expect(payload).toMatchObject({ ok: false, complete: false, state: "deleting", retryable: true });
  });

  it("falha no Storage é repassada com a camada e o relatório, sem declarar sucesso", async () => {
    mockService(() =>
      jsonResponse(
        {
          error: "Falha ao apagar os arquivos de mídia desta conexão no Storage.",
          code: "purge_storage_failed",
          complete: false,
          retryable: true,
          failedLayer: "storage",
          layers: { storage: { status: "failed", deletedObjects: 1 } },
        },
        502,
      ),
    );
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(502);
    expect(payload).toMatchObject({ complete: false, failedLayer: "storage", code: "purge_storage_failed", retryable: true });
    expect(payload.layers.storage.status).toBe("failed");
  });

  it("falha no banco é repassada (purge_database_failed)", async () => {
    mockService(() =>
      jsonResponse({ error: "Falha ao apagar conversas e mensagens no banco de dados.", code: "purge_database_failed", failedLayer: "database", layers: {} }, 502),
    );
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(502);
    expect(payload).toMatchObject({ complete: false, failedLayer: "database", code: "purge_database_failed" });
  });

  it("200 do serviço sem complete:true nunca vira sucesso", async () => {
    mockService(() => jsonResponse({ ok: true, layers: {} }));
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(502);
    expect(payload.complete).toBe(false);
    expect(payload.code).toBe("purge_unconfirmed");
  });

  it("retry após falha parcial com a conexão já marcada continua idempotente", async () => {
    adminResults.request_whatsapp_connection_purge = {
      data: { connection_id: SECOND_ID, state: "deleting", already_requested: true },
      error: null,
    };
    const fetchMock = mockService(() => jsonResponse(COMPLETE), () => jsonResponse({ error: "em exclusão", code: "connection_deleting" }, 409));
    const response = await post();
    expect(response.status).toBe(200);
    expect(purgeCalls(fetchMock)).toHaveLength(1);
  });

  it("retry depois que o banco já foi purgado repete a verificação no serviço", async () => {
    rpcResults.get_whatsapp_connection_purge_preflight = { data: null, error: { message: "connection_not_found" } };
    auditRow = { connection_id: SECOND_ID, purged_at: "2026-12-03T10:05:00Z" };
    const fetchMock = mockService(() => jsonResponse({ ...COMPLETE, alreadyDeleted: true }));
    const response = await post();
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.alreadyDeleted).toBe(true);
    expect(supabase.from).toHaveBeenCalledWith("whatsapp_connection_purges");
    expect(adminRequestCalls()).toHaveLength(0);
    expect(purgeCalls(fetchMock)).toHaveLength(1);
  });

  it("GET devolve número, contagens e bloqueios explicados", async () => {
    rpcResults.get_whatsapp_connection_purge_preflight = {
      data: {
        connection_id: SECOND_ID,
        phone_number: PHONE,
        deletion_requested_at: null,
        report: { conversations: 2, messages: 12, unattributed_messages: 3, blockers: ["unattributed_history"] },
      },
      error: null,
    };
    const response = await get();
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ connectionId: SECOND_ID, phoneNumber: PHONE, blockers: ["unattributed_history"] });
    expect(payload.report.messages).toBe(12);
    expect(payload.explanations).toHaveLength(1);
  });

  it("GET da conexão principal é bloqueado sem consultar o banco", async () => {
    const response = await get(MAIN_ID);
    expect(response.status).toBe(409);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("GET nunca usa o cliente administrativo", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(adminFactory).not.toHaveBeenCalled();
  });
});
