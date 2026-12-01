import { describe, it, expect } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";

function jsonRequest(body: unknown): NextRequest {
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

describe("POST /api/whatsapp/webhook", () => {
  it("falha fechado mesmo com um evento válido enquanto não há assinatura", async () => {
    const res = await POST(
      jsonRequest({
        provider: "baileys",
        external_message_id: "ext-9",
        customer_phone: "+5521900000001",
        connection_phone: "+5511900000000",
        message_type: "text",
        content: "Olá",
        timestamp: "2026-12-01T10:00:00.000Z",
      }),
    );

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.accepted).toBe(false);
    expect(body.persisted).toBe(false);
  });

  it("não tenta interpretar payloads inválidos enquanto o endpoint está desativado", async () => {
    const req = new Request("http://localhost/api/whatsapp/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ não json",
    }) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(503);
    expect((await res.json()).accepted).toBe(false);
  });
});
