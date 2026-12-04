import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, adminFactory } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  adminFactory: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: adminFactory }));

import { POST } from "./route";

const SITE = "https://customer-conversations.example";
const USER_ID = "aabbccdd-1122-4334-8555-aabbccddeeff";

function builder(result: { data: unknown; error: unknown }) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {};
  query.select = vi.fn(() => query);
  query.eq = vi.fn(() => query);
  query.neq = vi.fn(() => query);
  query.in = vi.fn(() => query);
  query.maybeSingle = vi.fn(async () => result);
  query.single = vi.fn(async () => result);
  return query;
}

function request(body: unknown) {
  return new NextRequest(`${SITE}/api/account/delete`, {
    method: "POST",
    headers: { origin: SITE, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/account/delete", () => {
  const userClient = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
  };
  const adminClient = {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: { admin: { getUserById: vi.fn(), deleteUser: vi.fn() } },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://baileys.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "server-only-token";
    createClientMock.mockResolvedValue(userClient);
    adminFactory.mockReturnValue(adminClient);
    userClient.auth.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    userClient.from.mockReturnValue(builder({ data: { organization_id: "405522e8-56f4-4af5-9bf6-a90cd0e3f754", role: "admin" }, error: null }));
    adminClient.from.mockReturnValue(builder({ data: null, error: null }));
    adminClient.rpc.mockReset();
  });

  it("não marca a organização se a versão nova do Baileys não estiver disponível", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } }),
    );

    const response = await POST(request({ expectedSlug: "minha-organizacao", acknowledgeIrreversible: true }));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.code).toBe("service_not_ready");
    expect(adminClient.rpc).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://baileys.example/organizations/405522e8-56f4-4af5-9bf6-a90cd0e3f754/purge");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
  });

  it("exige digitar o slug e confirmar a irreversibilidade", async () => {
    const response = await POST(request({ expectedSlug: "minha-organizacao", acknowledgeIrreversible: false }));
    expect(response.status).toBe(400);
    expect(adminClient.rpc).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("não permite que um membro sem papel admin inicie a exclusão", async () => {
    userClient.from.mockReturnValue(builder({ data: { organization_id: "405522e8-56f4-4af5-9bf6-a90cd0e3f754", role: "member" }, error: null }));
    const response = await POST(request({ expectedSlug: "minha-organizacao", acknowledgeIrreversible: true }));
    expect(response.status).toBe(403);
    expect(adminClient.rpc).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
