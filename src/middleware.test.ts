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

  it("permite acesso público a /bem-vindo e /login sem redirecionar", async () => {
    const passthrough = NextResponse.next();
    updateSessionMock.mockResolvedValue({
      response: passthrough,
      supabase: {},
      user: null,
    });

    const welcomeRes = await middleware(new NextRequest("https://app.example.com/bem-vindo"));
    expect(welcomeRes.headers.get("location")).toBeNull();

    const loginRes = await middleware(new NextRequest("https://app.example.com/login"));
    expect(loginRes.headers.get("location")).toBeNull();
  });

  it("não redireciona rotas /api/* para HTML de /login quando não autenticado", async () => {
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
