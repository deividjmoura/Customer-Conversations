import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { DELETE } from "./route";

const MAIN_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const SITE = "https://customer-conversations.example";

// Supabase client mock com a cadeia de consulta usada pela verificação de
// pertencimento (RLS-scoped: `from().select().eq().maybeSingle()`).
let ownedRow: { id: string; deletion_requested_at?: string | null } | null = { id: SECOND_ID };
let ownershipError: { message: string } | null = null;
const supabase = {
  rpc: vi.fn(),
  from: vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({ data: ownedRow, error: ownershipError })),
      })),
    })),
  })),
};

function call(id = SECOND_ID, body: unknown = { expectedPhone: "5547992209877" }) {
  return DELETE(
    new NextRequest(`${SITE}/api/whatsapp/connections/${id}/delete`, {
      method: "DELETE",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("DELETE /api/whatsapp/connections/[id]/delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = MAIN_ID;
    ownedRow = { id: SECOND_ID };
    ownershipError = null;
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
  });

  it("bloqueia origem cross-site sem tocar no Supabase", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "Origem da solicitação não autorizada." }), { status: 403 }),
    });
    const response = await DELETE(
      new NextRequest(`${SITE}/api/whatsapp/connections/${SECOND_ID}/delete`, {
        method: "DELETE",
        headers: { origin: "https://attacker.example", "content-type": "application/json" },
        body: JSON.stringify({ expectedPhone: "5547992209877" }),
      }),
      { params: Promise.resolve({ id: SECOND_ID }) },
    );
    expect(response.status).toBe(403);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("exclui o cadastro secundário e repassa o resultado do serviço", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ connection_id: SECOND_ID, deleted: true }));

    const response = await call(SECOND_ID, { expectedPhone: "5547992209877" });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ connection_id: SECOND_ID, deleted: true });
    expect(supabase.from).toHaveBeenCalledWith("whatsapp_connections");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://service.example/connections/${SECOND_ID}/delete-registration`,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      expectedPhone: "5547992209877",
    });
    fetchMock.mockRestore();
  });

  it("impede a exclusão da conexão principal configurada", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call(MAIN_ID, { expectedPhone: "5547996162721" });
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toContain("conexão principal");
    // Nem o banco nem o serviço são contatados para a conexão protegida.
    expect(supabase.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("impede a exclusão quando a conexão principal não está configurada", async () => {
    process.env.WHATSAPP_CONNECTION_ID = "";
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call(SECOND_ID);
    expect(response.status).toBe(409);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("bloqueia exclusão de conexão de outra organização (RLS retorna vazio)", async () => {
    // RLS-scoped: a conexão não pertence à org do administrador.
    ownedRow = null;
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const response = await call(SECOND_ID, { expectedPhone: "5547992209877" });
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain("não encontrada nesta organização");
    // O serviço não é contatado para uma conexão de outra org.
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("falha fechado se a verificação de tenant falhar antes da exclusão", async () => {
    ownershipError = { message: "database unavailable" };
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const response = await call(SECOND_ID, { expectedPhone: "5547992209877" });
    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("exige confirmação do telefone exato", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call(SECOND_ID, { expectedPhone: "" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("telefone");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("repassa falha do serviço com status apropriado (conversas preservadas)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse({ error: "Este número já possui conversas. O cadastro não pode ser excluído para preservar o histórico.", code: "connection_has_conversations" }, 409),
      );

    const response = await call(SECOND_ID, { expectedPhone: "5547992209877" });
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toContain("conversas");
    fetchMock.mockRestore();
  });

  it("repassa 404 quando a conexão não existe", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ error: "Conexão não encontrada.", code: "connection_not_found" }, 404));

    const response = await call(SECOND_ID, { expectedPhone: "5547992209877" });
    expect(response.status).toBe(404);
    fetchMock.mockRestore();
  });

  it("rejeita identificador inválido sem chamar o serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call("../../etc", { expectedPhone: "5547992209877" });
    expect(response.status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });
  it("cadastro em exclusão definitiva não usa o atalho de exclusão limitada", async () => {
    ownedRow = { id: SECOND_ID, deletion_requested_at: "2026-12-03T10:00:00Z" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({}));
    const response = await call(SECOND_ID, { expectedPhone: "+5547992209877" });
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("connection_deleting");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
