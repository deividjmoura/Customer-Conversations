import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  createClientMock,
  exchangeCodeMock,
  verifyOtpMock,
  getUserMock,
  rpcMock,
  signOutMock,
} = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  exchangeCodeMock: vi.fn(),
  verifyOtpMock: vi.fn(),
  getUserMock: vi.fn(),
  rpcMock: vi.fn(),
  signOutMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

import { GET } from "./route";

const SITE = "https://customer-conversations.example";

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    exchangeCodeMock.mockResolvedValue({ data: {}, error: null });
    verifyOtpMock.mockResolvedValue({ data: {}, error: null });
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          email: "ana@empresa.com.br",
          email_confirmed_at: "2026-12-03T20:00:00.000Z",
        },
      },
    });
    rpcMock.mockResolvedValue({
      data: { provisioned: true, organization_id: "org-1", role: "admin" },
      error: null,
    });
    signOutMock.mockResolvedValue({ error: null });
    createClientMock.mockResolvedValue({
      auth: {
        exchangeCodeForSession: exchangeCodeMock,
        verifyOtp: verifyOtpMock,
        getUser: getUserMock,
        signOut: signOutMock,
      },
      rpc: rpcMock,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("conclui troca PKCE, provisiona conta confirmada no servidor e redireciona com segurança", async () => {
    const res = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code&next=%2Fdashboard%3Farchived%3D1`),
    );

    expect(exchangeCodeMock).toHaveBeenCalledWith("pkce-code");
    expect(rpcMock).toHaveBeenCalledWith("provision_authenticated_account", {
      p_full_name: null,
      p_organization_name: null,
      p_invite_token: null,
    });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(`${SITE}/dashboard?archived=1`);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    "https://attacker.example/phish",
    "//attacker.example/phish",
    "/\\attacker.example/phish",
    "/auth/callback?code=loop",
    "/api/auth/logout",
  ])("impede redirecionamento malicioso (%s) após callback PKCE", async (maliciousNext) => {
    const url = new URL(`${SITE}/auth/callback`);
    url.searchParams.set("code", "pkce-code");
    url.searchParams.set("next", maliciousNext);

    const res = await GET(new NextRequest(url));
    expect(res.headers.get("location")).toBe(`${SITE}/dashboard`);
  });

  it("usa sempre o domínio canônico NEXT_PUBLIC_SITE_URL em produção mesmo se request.url vier com outro host", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);

    const res = await GET(
      new NextRequest("https://poisoned-host.example/auth/callback?code=pkce-code"),
    );
    expect(res.headers.get("location")).toBe(`${SITE}/dashboard`);
  });

  it("bloqueia usuário sem e-mail confirmado, encerra sessão e redireciona com erro", async () => {
    getUserMock.mockResolvedValueOnce({
      data: {
        user: {
          id: "user-unconfirmed",
          email: "pendente@empresa.com.br",
          email_confirmed_at: null,
        },
      },
    });

    const res = await GET(new NextRequest(`${SITE}/auth/callback?code=pkce-code`));
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(`${SITE}/login?auth_error=auth_failed`);
  });

  it("redireciona para /login?auth_error=link_expired quando o link mágico expirou", async () => {
    const res = await GET(
      new NextRequest(`${SITE}/auth/callback?error=access_denied&error_code=otp_expired`),
    );
    expect(res.headers.get("location")).toBe(`${SITE}/login?auth_error=link_expired`);
    expect(exchangeCodeMock).not.toHaveBeenCalled();
  });

  it("orienta abrir no mesmo navegador quando o verificador PKCE está ausente", async () => {
    exchangeCodeMock.mockResolvedValueOnce({
      data: null,
      error: new Error("both auth code and code verifier should be non-empty"),
    });

    const res = await GET(new NextRequest(`${SITE}/auth/callback?code=pkce-code`));
    expect(res.headers.get("location")).toBe(`${SITE}/login?auth_error=same_browser_required`);
  });

  it("encerra sessão parcial e informa erro quando convite está expirado, revogado ou reutilizado", async () => {
    const inviteToken = "a".repeat(64);
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "invalid_or_expired_invitation" },
    });

    const res = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code&invite=${inviteToken}`),
    );
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(res.headers.get("location")).toBe(`${SITE}/login?auth_error=invalid_invitation`);
  });

  it("impede associação a outro tenant quando usuário já pertence a uma organização", async () => {
    const inviteToken = "c".repeat(64);
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "user_already_in_organization", code: "23505" },
    });

    const res = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code&invite=${inviteToken}`),
    );
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(res.headers.get("location")).toBe(
      `${SITE}/login?auth_error=already_in_organization`,
    );
  });

  it("encerra sessão e redireciona para /cadastro quando aceites jurídicos obrigatórios estão ausentes ou têm versão inválida", async () => {
    const inviteToken = "d".repeat(64);
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "legal_consent_required", code: "42501" },
    });

    const resMissing = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code&invite=${inviteToken}`),
    );
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(resMissing.headers.get("location")).toBe(
      `${SITE}/cadastro?auth_error=legal_consent_required&convite=${inviteToken}`,
    );

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "invalid_legal_document_version", code: "22023" },
    });
    const resInvalidVer = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code`),
    );
    expect(signOutMock).toHaveBeenCalledTimes(2);
    expect(resInvalidVer.headers.get("location")).toBe(
      `${SITE}/cadastro?auth_error=legal_consent_required`,
    );
  });

  it("nunca trata falha de provisionamento ou payload incompleto como login bem-sucedido", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "function provision_authenticated_account does not exist", code: "42883" },
    });
    const resRpcError = await GET(new NextRequest(`${SITE}/auth/callback?code=pkce-code`));
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(resRpcError.headers.get("location")).toBe(
      `${SITE}/login?auth_error=provisioning_failed`,
    );

    rpcMock.mockResolvedValueOnce({
      data: { provisioned: false, reason: "unexpected" },
      error: null,
    });
    const resIncomplete = await GET(new NextRequest(`${SITE}/auth/callback?code=pkce-code`));
    expect(signOutMock).toHaveBeenCalledTimes(2);
    expect(resIncomplete.headers.get("location")).toBe(
      `${SITE}/login?auth_error=provisioning_failed`,
    );

    errSpy.mockRestore();
  });
});
