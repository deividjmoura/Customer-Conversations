import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, signInWithOtpMock, signOutMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  signInWithOtpMock: vi.fn(),
  signOutMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

import { POST } from "./route";
import { POST as LOGOUT_POST } from "../logout/route";
import { magicLinkRateLimiter } from "@/lib/auth/rate-limit";

const SITE = "https://customer-conversations.example";

function makeRequest(
  body: unknown,
  options: { origin?: string; ip?: string } = {},
) {
  return new NextRequest(`${SITE}/api/auth/magic-link`, {
    method: "POST",
    headers: {
      origin: options.origin ?? SITE,
      "content-type": "application/json",
      ...(options.ip ? { "x-forwarded-for": options.ip } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/magic-link & POST /api/auth/logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    magicLinkRateLimiter.reset();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    signInWithOtpMock.mockResolvedValue({ data: {}, error: null });
    signOutMock.mockResolvedValue({ error: null });
    createClientMock.mockResolvedValue({
      auth: {
        signInWithOtp: signInWithOtpMock,
        signOut: signOutMock,
      },
    });
  });

  it("bloqueia origem cross-site (CSRF) antes de chamar o Supabase", async () => {
    const res = await POST(
      makeRequest(
        { email: "ana@empresa.com.br", intent: "login" },
        { origin: "https://malicioso.example" },
      ),
    );
    expect(res.status).toBe(403);
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it("rejeita e-mail inválido com erro 400", async () => {
    const res = await POST(
      makeRequest({ email: "email-invalido@@x", intent: "login" }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("e-mail válido");
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it("exige aceite explícito de Termos e Privacidade no cadastro (signup)", async () => {
    const res = await POST(
      makeRequest({
        email: "novo@empresa.com.br",
        intent: "signup",
        acceptedTerms: true,
        acceptedPrivacy: false,
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Termos de Uso");
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it("envia link mágico no cadastro com shouldCreateUser=true, versões de consentimento e sem aceitar tenant_id externo", async () => {
    const res = await POST(
      makeRequest({
        email: "  Admin@Empresa.com.br ",
        intent: "signup",
        fullName: "Maria Silva",
        organizationName: "Empresa Silva",
        organizationId: "99999999-9999-4999-8999-999999999999",
        role: "superadmin",
        acceptedTerms: true,
        acceptedPrivacy: true,
        next: "https://evil.example/steal",
      }),
    );

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toEqual({ ok: true, cooldownSeconds: 60 });

    expect(signInWithOtpMock).toHaveBeenCalledTimes(1);
    const callArg = signInWithOtpMock.mock.calls[0][0];
    expect(callArg.email).toBe("admin@empresa.com.br");
    expect(callArg.options.shouldCreateUser).toBe(true);
    // Open redirect bloqueado: next externo cai no /dashboard padrão.
    expect(callArg.options.emailRedirectTo).toBe(`${SITE}/auth/callback`);
    expect(callArg.options.data).toMatchObject({
      full_name: "Maria Silva",
      organization_name: "Empresa Silva",
      legal_terms_version: "0.2-draft",
      legal_privacy_version: "0.2-draft",
    });
    // Nunca propaga organization_id ou role do navegador.
    expect(callArg.options.data).not.toHaveProperty("organizationId");
    expect(callArg.options.data).not.toHaveProperty("organization_id");
    expect(callArg.options.data).not.toHaveProperty("role");
  });

  it("evita enumeração pública de usuários no login quando o e-mail ainda não possui conta", async () => {
    signInWithOtpMock.mockResolvedValueOnce({
      data: null,
      error: new Error("Signups not allowed for otp"),
    });

    const resUnknown = await POST(
      makeRequest({ email: "naoexiste@empresa.com.br", intent: "login" }),
    );
    const bodyUnknown = await resUnknown.json();

    signInWithOtpMock.mockResolvedValueOnce({ data: {}, error: null });
    const resKnown = await POST(
      makeRequest({ email: "existe@empresa.com.br", intent: "login" }),
    );
    const bodyKnown = await resKnown.json();

    expect(resUnknown.status).toBe(200);
    expect(resKnown.status).toBe(200);
    expect(bodyUnknown).toEqual(bodyKnown);
    expect(signInWithOtpMock.mock.calls[0][0].options.shouldCreateUser).toBe(false);
  });

  it("limita frequência de reenvio para o mesmo e-mail com 429 e Retry-After", async () => {
    const first = await POST(
      makeRequest({ email: "rate@empresa.com.br", intent: "login" }, { ip: "203.0.113.10" }),
    );
    expect(first.status).toBe(200);

    const immediateRetry = await POST(
      makeRequest({ email: "rate@empresa.com.br", intent: "login" }, { ip: "203.0.113.10" }),
    );
    expect(immediateRetry.status).toBe(429);
    expect(Number(immediateRetry.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(signInWithOtpMock).toHaveBeenCalledTimes(1);
  });

  it("encerra a sessão no servidor em POST /api/auth/logout e bloqueia origem externa", async () => {
    const blocked = await LOGOUT_POST(
      new NextRequest(`${SITE}/api/auth/logout`, {
        method: "POST",
        headers: { origin: "https://attacker.example" },
      }),
    );
    expect(blocked.status).toBe(403);
    expect(signOutMock).not.toHaveBeenCalled();

    const ok = await LOGOUT_POST(
      new NextRequest(`${SITE}/api/auth/logout`, {
        method: "POST",
        headers: { origin: SITE },
      }),
    );
    expect(ok.status).toBe(200);
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });
});
