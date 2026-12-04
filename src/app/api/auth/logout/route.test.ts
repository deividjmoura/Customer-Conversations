import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { sameOriginMock, configuredMock, createClientMock } = vi.hoisted(() => ({
  sameOriginMock: vi.fn(),
  configuredMock: vi.fn(),
  createClientMock: vi.fn(),
}));

vi.mock("@/lib/http/request-guards", () => ({ isSameOriginRequest: sameOriginMock }));
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: configuredMock }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

import { POST } from "./route";

const SITE = "https://customer-conversations.example";

function request(origin = SITE) {
  return new NextRequest(`${SITE}/api/auth/logout`, {
    method: "POST",
    headers: { origin },
  });
}

describe("POST /api/auth/logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sameOriginMock.mockReturnValue(true);
    configuredMock.mockReturnValue(true);
    createClientMock.mockResolvedValue({
      auth: { signOut: vi.fn().mockResolvedValue({ error: null }) },
    });
  });

  it("recusa origem externa sem tocar na sessão", async () => {
    sameOriginMock.mockReturnValueOnce(false);
    const response = await POST(request("https://attacker.example"));
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("confirma logout somente após signOut do servidor", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(createClientMock).toHaveBeenCalledTimes(1);
  });

  it("retorna falha quando Supabase não consegue encerrar a sessão", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: new Error("revoke failed") });
    createClientMock.mockResolvedValue({ auth: { signOut } });

    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, code: "logout_failed" });
  });

  it("retorna falha se o cliente de sessão não puder ser criado", async () => {
    createClientMock.mockRejectedValue(new Error("auth unavailable"));

    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, code: "logout_failed" });
  });

  it("mantém modo demonstração sem exigir cliente Supabase", async () => {
    configuredMock.mockReturnValue(false);

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
