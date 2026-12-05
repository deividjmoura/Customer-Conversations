import { createHmac } from "node:crypto";
import { describe, it, expect, afterEach } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";

const ORIGINAL_SECRET = process.env.WHATSAPP_WEBHOOK_SECRET;

function jsonRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

describe("POST /api/whatsapp/webhook", () => {
  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) delete process.env.WHATSAPP_WEBHOOK_SECRET;
    else process.env.WHATSAPP_WEBHOOK_SECRET = ORIGINAL_SECRET;
  });

  it("permanece desativado e não aceita eventos externos", async () => {
    delete process.env.WHATSAPP_WEBHOOK_SECRET;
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

  it("rejeita assinatura HMAC inválida ou ausente com 401 quando WHATSAPP_WEBHOOK_SECRET está configurado", async () => {
    process.env.WHATSAPP_WEBHOOK_SECRET = "webhook-hmac-secret-test-32chars";
    const payload = { event: "ping" };
    const unsigned = await POST(jsonRequest(payload));
    expect(unsigned.status).toBe(401);

    const forged = await POST(
      jsonRequest(payload, { "x-hub-signature-256": `sha256=${"0".repeat(64)}` }),
    );
    expect(forged.status).toBe(401);

    const validSig = createHmac("sha256", process.env.WHATSAPP_WEBHOOK_SECRET)
      .update(JSON.stringify(payload), "utf8")
      .digest("hex");
    const signed = await POST(
      jsonRequest(payload, { "x-hub-signature-256": `sha256=${validSig}` }),
    );
    expect(signed.status).toBe(503);
  });

  it("mantém a rota externa desativada sem interpretar payloads", async () => {
    delete process.env.WHATSAPP_WEBHOOK_SECRET;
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
