import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/config", () => ({
  getSiteUrl: () => "https://customer-conversations.example",
}));

import { isSameOriginRequest } from "./request-guards";

const SITE = "https://customer-conversations.example";

function request(headers: Record<string, string>) {
  return new NextRequest(`${SITE}/api/test`, { method: "POST", headers });
}

describe("isSameOriginRequest", () => {
  it("aceita a própria origem", () => {
    expect(isSameOriginRequest(request({ origin: SITE }))).toBe(true);
  });

  it("aceita referer quando origin está ausente", () => {
    expect(isSameOriginRequest(request({ referer: `${SITE}/dashboard` }))).toBe(true);
  });

  it("aceita o host que recebeu a requisição mesmo com domínio canônico diferente", () => {
    const preview = "https://web-production-abc.up.railway.app";
    const req = new NextRequest(`${preview}/api/test`, {
      method: "POST",
      headers: { origin: preview },
    });
    expect(isSameOriginRequest(req)).toBe(true);
    expect(isSameOriginRequest(req, "https://outro-dominio.example")).toBe(true);
  });

  it("bloqueia origem externa, ausente ou referer inválido", () => {
    expect(isSameOriginRequest(request({ origin: "https://attacker.example" }))).toBe(false);
    expect(isSameOriginRequest(request({}))).toBe(false);
    expect(isSameOriginRequest(request({ referer: "not-a-url" }))).toBe(false);
  });
});
