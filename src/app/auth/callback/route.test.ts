import { beforeEach, describe, expect, it, vi } from "vitest";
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
    exchangeCodeMock.mockResolvedValue({ data: {}, error: null });
    verifyOtpMock.mockResolvedValue({ data: {}, error: null });
    getUserMock.mockResolvedValue({
      data: { user: { id: "user-1", email: "ana@empresa.com.br" } },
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
    expect(res.headers.get("location")).toBe(`${SITE}/dashboard?archived=1`);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("impede open redirect no parâmetro next após autenticação", async () => {
    const res = await GET(
      new NextRequest(`${SITE}/auth/callback?code=pkce-code&next=https://attacker.example/phish`),
    );
    expect(res.headers.get("location")).toBe(`${SITE}/dashboard`);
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

  it("encerra sessão parcial e informa erro quando convite está expirado ou inválido", async () => {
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
});
