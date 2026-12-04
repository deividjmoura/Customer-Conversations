import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  createClientMock,
  createAdminClientMock,
  signInWithOtpMock,
  signOutMock,
  userRpcMock,
  adminRpcMock,
} = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  signInWithOtpMock: vi.fn(),
  signOutMock: vi.fn(),
  userRpcMock: vi.fn(),
  adminRpcMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: createAdminClientMock,
}));

import { POST } from "./route";
import { POST as LOGOUT_POST } from "../logout/route";

const SITE = "https://customer-conversations.example";

function makeRequest(
  body: unknown,
  options: { origin?: string; ip?: string; urlHost?: string } = {},
) {
  const base = options.urlHost ?? SITE;
  return new NextRequest(`${base}/api/auth/magic-link`, {
    method: "POST",
    headers: {
      origin: options.origin ?? base,
      "content-type": "application/json",
      ...(options.ip ? { "x-forwarded-for": options.ip } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/magic-link & POST /api/auth/logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key-server-only");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    vi.stubEnv("AUTH_RATE_LIMIT_SECRET", "segredo-teste-servidor-hmac-0123456789");
    signInWithOtpMock.mockResolvedValue({ data: {}, error: null });
    signOutMock.mockResolvedValue({ error: null });
    adminRpcMock.mockResolvedValue({
      data: { allowed: true, reason: null, retry_after_seconds: 60 },
      error: null,
    });
    createAdminClientMock.mockReturnValue({
      rpc: adminRpcMock,
    });
    createClientMock.mockResolvedValue({
      auth: {
        signInWithOtp: signInWithOtpMock,
        signOut: signOutMock,
      },
      rpc: userRpcMock,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("bloqueia origem cross-site (CSRF) antes de chamar o Supabase", async () => {
    const res = await POST(
      makeRequest(
        { email: "ana@empresa.com.br", intent: "login" },
        { origin: "https://malicioso.example" },
      ),
    );
    expect(res.status).toBe(403);
    expect(adminRpcMock).not.toHaveBeenCalled();
    expect(userRpcMock).not.toHaveBeenCalled();
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it("falha fechado (503) sem usar cliente anon quando SUPABASE_SERVICE_ROLE_KEY está ausente", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    createAdminClientMock.mockReturnValueOnce(null);

    const res = await POST(
      makeRequest({ email: "ana@empresa.com.br", intent: "login" }),
    );

    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect((await res.json()).code).toBe("rate_limit_unavailable");
    expect(userRpcMock).not.toHaveBeenCalled();
    expect(signInWithOtpMock).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("falha fechado (503) em produção caso NEXT_PUBLIC_SITE_URL não esteja configurada com HTTPS", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://inseguro.example");

    const res = await POST(
      makeRequest(
        { email: "ana@empresa.com.br", intent: "login" },
        { urlHost: "http://inseguro.example", origin: "http://inseguro.example" },
      ),
    );
    expect(res.status).toBe(503);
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
    expect(adminRpcMock).not.toHaveBeenCalled();
    expect(signInWithOtpMock).not.toHaveBeenCalled();
  });

  it("usa o cliente admin exclusivamente para consume_auth_rate_limit e envia evidência completa de aceite jurídico no cadastro", async () => {
    vi.stubEnv("TRUSTED_PROXY_DEPTH", "1");
    const rawInvite = "b".repeat(64);
    const res = await POST(
      makeRequest(
        {
          email: "  Admin@Empresa.com.br ",
          intent: "signup",
          fullName: "Maria Silva",
          organizationName: "Empresa Silva",
          organizationId: "99999999-9999-4999-8999-999999999999",
          role: "superadmin",
          inviteToken: rawInvite,
          acceptedTerms: true,
          acceptedPrivacy: true,
          next: "https://evil.example/steal",
        },
        { ip: "203.0.113.44" },
      ),
    );

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toEqual({ ok: true, cooldownSeconds: 60 });

    // O cliente admin chama exclusivamente consume_auth_rate_limit; o cliente anon/sessão nunca chama RPCs aqui.
    expect(adminRpcMock).toHaveBeenCalledTimes(1);
    expect(adminRpcMock.mock.calls[0][0]).toBe("consume_auth_rate_limit");
    expect(adminRpcMock.mock.calls[0][1].p_email_key).toMatch(/^email:[0-9a-f]{64}$/);
    expect(adminRpcMock.mock.calls[0][1].p_ip_key).toMatch(/^ip:[0-9a-f]{64}$/);
    expect(adminRpcMock.mock.calls[0][1].p_email_key).not.toContain("admin");
    expect(userRpcMock).not.toHaveBeenCalled();

    expect(signInWithOtpMock).toHaveBeenCalledTimes(1);
    const callArg = signInWithOtpMock.mock.calls[0][0];
    expect(callArg.email).toBe("admin@empresa.com.br");
    expect(callArg.options.shouldCreateUser).toBe(true);
    expect(callArg.options.emailRedirectTo).toBe(`${SITE}/auth/callback?invite=${rawInvite}`);
    expect(callArg.options.data).toMatchObject({
      full_name: "Maria Silva",
      accepted_terms: true,
      accepted_privacy: true,
      legal_terms_version: "0.2-draft",
      legal_privacy_version: "0.2-draft",
    });
    expect(callArg.options.data.invite_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(callArg.options.data).not.toHaveProperty("invite_token");
    expect(callArg.options.data).not.toHaveProperty("organizationId");
    expect(callArg.options.data).not.toHaveProperty("organization_id");
    expect(callArg.options.data).not.toHaveProperty("role");
  });

  it("evita enumeração pública de usuários no login e passa p_ip_key nulo quando não há proxy confiável", async () => {
    signInWithOtpMock.mockResolvedValueOnce({
      data: null,
      error: new Error("Signups not allowed for otp"),
    });

    const resUnknown = await POST(
      makeRequest(
        { email: "naoexiste@empresa.com.br", intent: "login" },
        { ip: "198.51.100.1" },
      ),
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
    expect(adminRpcMock.mock.calls[0][1].p_ip_key).toBeNull();
    expect(signInWithOtpMock.mock.calls[0][0].options.shouldCreateUser).toBe(false);
  });

  it("retorna 429 e Retry-After quando o rate limit compartilhado no PostgreSQL bloqueia repetição ou rajada concorrente", async () => {
    adminRpcMock
      .mockResolvedValueOnce({
        data: { allowed: true, reason: null, retry_after_seconds: 60 },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { allowed: false, reason: "email_cooldown", retry_after_seconds: 58 },
        error: null,
      });

    const [first, second] = await Promise.all([
      POST(makeRequest({ email: "rate@empresa.com.br", intent: "login" }, { ip: "198.51.100.1" })),
      POST(makeRequest({ email: "rate@empresa.com.br", intent: "login" }, { ip: "203.0.113.9" })),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("58");
    expect(signInWithOtpMock).toHaveBeenCalledTimes(1);
  });

  it("falha fechado com 503 e Retry-After quando o mecanismo compartilhado de rate limit falha", async () => {
    adminRpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "connection refused", code: "08006" },
    });

    const res = await POST(
      makeRequest({ email: "ana@empresa.com.br", intent: "login" }),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect((await res.json()).code).toBe("rate_limit_unavailable");
    expect(signInWithOtpMock).not.toHaveBeenCalled();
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
