// Integração REAL entre a rota Next.js de pareamento e a camada HTTP do
// serviço Baileys: um servidor TCP de verdade (node:http) implementa o
// contrato exato do serviço (mesmas rotas, bearer token, corpos e mapeamento
// de erros — espelhado e coberto por http-app.test.js no serviço) e a rota
// real `POST /api/whatsapp/pairing` o alcança com fetch real. Só o banco
// (guard admin + RPCs) é simulado, como nos demais testes de rota.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { POST } from "./route";

const MAIN_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const THIRD_ID = "304411d7-45e3-49e4-8af5-a90cd0e3f743";
const SITE = "https://customer-conversations.example";
const SERVICE_TOKEN = "service-token-integration";

type ServiceCall = { path: string; method: string; auth: string | undefined; body: Record<string, unknown> };

const supabase = { rpc: vi.fn() };

let server: Server | null = null;
let calls: ServiceCall[] = [];
let responses: Map<string, { status: number; payload: unknown }> = new Map();

function startStubService(): Promise<number> {
  server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk: Buffer) => {
      raw += chunk;
    });
    request.on("end", () => {
      const path = new URL(request.url || "/", "http://localhost").pathname;
      let body: Record<string, unknown> = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      calls.push({ path, method: request.method ?? "", auth: request.headers.authorization, body });

      if (path === "/health") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ sessions: 0 }));
        return;
      }

      const auth = request.headers.authorization;
      if (auth !== `Bearer ${SERVICE_TOKEN}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized", code: "unauthorized" }));
        return;
      }

      const scripted = responses.get(`${request.method} ${path}`);
      if (!scripted) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "not_found", code: "not_found" }));
        return;
      }
      response.writeHead(scripted.status, { "content-type": "application/json" });
      response.end(JSON.stringify(scripted.payload));
    });
  });
  server.listen(0, "127.0.0.1");
  return new Promise((resolve) => {
    server!.once("listening", () => resolve((server!.address() as AddressInfo).port));
  });
}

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

describe("integração rota de pareamento ↔ serviço Baileys (HTTP real)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    calls = [];
    responses = new Map();
    const port = await startStubService();
    process.env.WHATSAPP_SERVICE_URL = `http://127.0.0.1:${port}`;
    process.env.WHATSAPP_SERVICE_TOKEN = SERVICE_TOKEN;
    process.env.WHATSAPP_CONNECTION_ID = MAIN_ID;
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.rpc.mockResolvedValue({ data: { connection_id: SECOND_ID }, error: null });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  it("fluxo completo de um número novo: RPC registra, serviço gera o código e a rota devolve ao painel", async () => {
    responses.set("POST /connections/203311c6-34d2-49d0-a2f7-b8cd9b22f632/pairing", {
      status: 200,
      payload: { code: "ABCD-1234", expiresInSeconds: 60, connectionId: SECOND_ID, reused: false },
    });

    const response = await POST(request({ phone: "(47) 99220-9877", accountType: "business" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      code: "ABCD-1234",
      expiresInSeconds: 60,
      connectionId: SECOND_ID,
      reused: false,
    });

    expect(supabase.rpc).toHaveBeenCalledWith("ensure_whatsapp_connection", {
      p_phone_number: "+5547992209877",
      p_account_type: "business",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: `/connections/${SECOND_ID}/pairing`,
      method: "POST",
      auth: `Bearer ${SERVICE_TOKEN}`,
      body: { phone: "5547992209877" },
    });
  });

  it("número já cadastrado reutiliza a conexão existente e marca reused", async () => {
    supabase.rpc.mockResolvedValue({ data: { connection_id: SECOND_ID }, error: null });
    responses.set(`POST /connections/${SECOND_ID}/pairing`, {
      status: 200,
      payload: { code: "ABCD-1234", expiresInSeconds: 45, connectionId: SECOND_ID, reused: true },
    });

    const response = await POST(request({ phone: "+5547992209877" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload.reused).toBe(true);
    expect(payload.code).toBe("ABCD-1234");
  });

  it("dois números diferentes geram solicitações independentes ao serviço", async () => {
    responses.set(`POST /connections/${SECOND_ID}/pairing`, {
      status: 200,
      payload: { code: "CODE-A", expiresInSeconds: 60, connectionId: SECOND_ID, reused: false },
    });
    responses.set(`POST /connections/${THIRD_ID}/pairing`, {
      status: 200,
      payload: { code: "CODE-B", expiresInSeconds: 60, connectionId: THIRD_ID, reused: false },
    });

    const first = await POST(request({ phone: "47992209877" }));
    const firstPayload = (await first.json()) as Record<string, unknown>;
    supabase.rpc.mockResolvedValue({ data: { connection_id: THIRD_ID }, error: null });
    const second = await POST(request({ phone: "47993333333" }));
    const secondPayload = (await second.json()) as Record<string, unknown>;

    expect(firstPayload.code).toBe("CODE-A");
    expect(secondPayload.code).toBe("CODE-B");
    expect(calls.map((call) => call.path)).toEqual([
      `/connections/${SECOND_ID}/pairing`,
      `/connections/${THIRD_ID}/pairing`,
    ]);
  });

  it("recusa específica do serviço chega ao painel com causa e código (sessão já registrada)", async () => {
    responses.set(`POST /connections/${SECOND_ID}/pairing`, {
      status: 409,
      payload: {
        error: "Este número já possui uma sessão WhatsApp registrada.",
        code: "session_already_registered",
      },
    });

    const response = await POST(request({ phone: "47992209877" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(409);
    expect(payload.code).toBe("session_already_registered");
    expect(String(payload.error)).toMatch(/já possui uma sessão/);
  });

  it("socket não pronto no serviço vira 503 com código rastreável", async () => {
    responses.set(`POST /connections/${SECOND_ID}/pairing`, {
      status: 503,
      payload: { error: "O serviço WhatsApp ainda está conectando.", code: "socket_not_ready" },
    });

    const response = await POST(request({ phone: "47992209877" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(503);
    expect(payload.code).toBe("socket_not_ready");
  });

  it("serviço de verdade indisponível (conexão recusada) produz erro seguro, sem URL nem token", async () => {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    const deadPort = Number(new URL(process.env.WHATSAPP_SERVICE_URL!).port);

    const response = await POST(request({ phone: "47992209877" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(502);
    expect(payload.code).toBe("connection_refused");
    expect(String(payload.error)).not.toMatch(/127\.0\.0\.1/);
    expect(String(payload.error)).not.toContain(SERVICE_TOKEN);
    expect(Number(new URL(process.env.WHATSAPP_SERVICE_URL ?? "http://x").port)).toBe(deadPort);
  });

  it("falha da RPC de cadastro vira 409 com mensagem clara e não chega a chamar o serviço", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "phone_already_registered" } });

    const response = await POST(request({ phone: "47992209877" }));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(409);
    expect(String(payload.error)).toMatch(/já está cadastrado/);
    expect(calls).toHaveLength(0);
  });

  it("usuário sem autorização é bloqueado antes de qualquer chamada ao serviço", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(
        JSON.stringify({ error: "Somente administradores podem conectar o WhatsApp." }),
        { status: 403 },
      ),
    });

    const response = await POST(request({ phone: "47992209877" }));
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
