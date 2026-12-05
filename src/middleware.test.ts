import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const updateSessionMock = vi.fn();

vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: (...args: unknown[]) => updateSessionMock(...args),
}));

import { middleware } from "./middleware";

describe("middleware", () => {
  beforeEach(() => {
    updateSessionMock.mockReset();
  });

  it("permite acesso público a /bem-vindo, /login, /cadastro e rotas jurídicas sem redirecionar", async () => {
    const passthrough = NextResponse.next();
    updateSessionMock.mockResolvedValue({
      response: passthrough,
      supabase: {},
      user: null,
    });

    for (const publicPath of [
      "/bem-vindo",
      "/login",
      "/cadastro",
      "/privacidade",
      "/termos",
      "/uso-aceitavel",
      "/seguranca",
      "/dpa",
      "/retencao-e-exclusao",
      "/consentimento-whatsapp",
      "/resposta-a-incidentes",
      "/contato",
    ]) {
      const res = await middleware(new NextRequest(`https://app.example.com${publicPath}`));
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("redireciona usuário já autenticado de /login e /cadastro para /dashboard, mas mantém páginas jurídicas acessíveis", async () => {
    updateSessionMock.mockResolvedValue({
      response: NextResponse.next(),
      supabase: {},
      user: { id: "user-1" },
    });

    const loginRes = await middleware(new NextRequest("https://app.example.com/login"));
    expect(loginRes.headers.get("location")).toBe("https://app.example.com/dashboard");

    const signupRes = await middleware(new NextRequest("https://app.example.com/cadastro"));
    expect(signupRes.headers.get("location")).toBe("https://app.example.com/dashboard");

    const authErrorRes = await middleware(
      new NextRequest("https://app.example.com/login?auth_error=provisioning_failed"),
    );
    expect(authErrorRes.headers.get("location")).toBeNull();

    const privacyRes = await middleware(new NextRequest("https://app.example.com/privacidade"));
    expect(privacyRes.headers.get("location")).toBeNull();
  });

  it("não redireciona rotas /api/* para HTML de /login nem dispara updateSession em /api/* ou páginas jurídicas", async () => {
    const passthrough = NextResponse.next();
    updateSessionMock.mockResolvedValue({
      response: passthrough,
      supabase: {},
      user: null,
    });

    const apiRes = await middleware(
      new NextRequest("https://app.example.com/api/conversations/123/messages"),
    );
    expect(apiRes.headers.get("location")).toBeNull();

    const legalRes = await middleware(
      new NextRequest("https://app.example.com/privacidade"),
    );
    expect(legalRes.headers.get("location")).toBeNull();
    expect(updateSessionMock).not.toHaveBeenCalled();
  });

  it("redireciona rotas protegidas não autenticadas para /login sem segunda chamada getUser()", async () => {
    const getUser = vi.fn();
    updateSessionMock.mockResolvedValue({
      response: NextResponse.next(),
      supabase: { auth: { getUser } },
      user: null,
    });

    const res = await middleware(
      new NextRequest("https://app.example.com/dashboard?tab=unread"),
    );
    expect(getUser).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(
      "https://app.example.com/login?next=%2Fdashboard%3Ftab%3Dunread",
    );
  });
});
