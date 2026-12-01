import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";

const ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
];

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function jsonRequest(body: unknown): NextRequest {
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const validEvent = {
  provider: "baileys",
  external_message_id: "ext-9",
  customer_phone: "+5521900000001",
  connection_phone: "+5511900000000",
  message_type: "text",
  content: "Olá",
  timestamp: "2026-12-01T10:00:00.000Z",
};

describe("POST /api/whatsapp/webhook", () => {
  it("503 quando o Supabase não está configurado", async () => {
    const res = await POST(jsonRequest(validEvent));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.accepted).toBe(false);
  });

  it("400 para corpo inválido", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const req = new Request("http://localhost/api/whatsapp/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ não json",
    }) as unknown as NextRequest;
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("aceita evento normalizado e não persiste (contrato pendente)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const res = await POST(jsonRequest(validEvent));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accepted).toBe(true);
    expect(body.external_message_id).toBe("ext-9");
    expect(body.persisted).toBe(false);
    expect(body.note).toContain("WhatsApp");
  });

  it("422 para evento sem contrato", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const res = await POST(jsonRequest({ evento: "qualquer" }));
    expect(res.status).toBe(422);
  });

  it("422 para evento inbound inválido", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const res = await POST(jsonRequest({ ...validEvent, message_type: "sticker" }));
    expect(res.status).toBe(422);
  });

  it("aceita envelope { event: ... }", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const res = await POST(jsonRequest({ event: validEvent }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accepted).toBe(true);
  });
});
