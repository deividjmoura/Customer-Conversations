import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
    rpc: vi.fn(),
  };
  return { createClientMock: vi.fn(), supabaseMock: supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://customer-conversations.vercel.app" }));

import { DELETE } from "./route";

const SITE = "https://customer-conversations.vercel.app";
const CONV_ID = "11111111-1111-4111-8111-111111111111";
const MSG_ID = "33333333-3333-4333-8333-333333333333";
const CONN_ID = "55555555-5555-4555-8555-555555555555";

let deleteErrorArg: { message: string } | null = null;

function setupSupabase(role: "admin" | "seller" | null = "admin") {
  createClientMock.mockResolvedValue(supabaseMock);
  supabaseMock.auth.getUser.mockResolvedValue({
    data: { user: role ? { id: "user-1" } : null },
  });
  supabaseMock.from.mockImplementation((table: string) => {
    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: role ? { role } : null }) }),
        }),
      };
    }
    if (table === "conversations") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { id: CONV_ID }, error: null }),
            }),
          }),
        }),
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });
}

function call(role: "admin" | "seller" | null = "admin", deleteError?: { message: string }) {
  return DELETE(
    new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages/${MSG_ID}`, {
      method: "DELETE",
      headers: { origin: SITE, "x-whatsapp-connection-id": CONN_ID },
    }),
    { params: Promise.resolve({ id: CONV_ID, messageId: MSG_ID }) },
  );
}

describe("DELETE /api/conversations/[id]/messages/[messageId] (exclusão local, #145)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteErrorArg = null;
    setupSupabase();
    supabaseMock.rpc.mockImplementation((fn: string) => {
      if (fn === "locally_delete_message") {
        if (deleteErrorArg) return Promise.resolve({ error: deleteErrorArg, data: null });
        return Promise.resolve({
          data: {
            deleted: true,
            message_id: MSG_ID,
            scope: { local_only: true, whatsapp_revoked: false },
          },
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejeita cross-site antes de acessar o Supabase", async () => {
    const request = new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages/${MSG_ID}`, {
      method: "DELETE",
      headers: { origin: "https://attacker.example" },
    });
    const response = await DELETE(request, { params: Promise.resolve({ id: CONV_ID, messageId: MSG_ID }) });
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("exclui localmente e informa o escopo real (local_only, whatsapp_revoked false)", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.scope).toEqual({ local_only: true, whatsapp_revoked: false });
    const rpcCall = supabaseMock.rpc.mock.calls.find((c) => c[0] === "locally_delete_message");
    expect(rpcCall?.[1]).toEqual({ p_conversation_id: CONV_ID, p_message_id: MSG_ID });
  });

  it("bloqueia não-admin", async () => {
    setupSupabase("seller");
    const response = await call("seller");
    expect(response.status).toBe(403);
  });

  it("mapeia cross_tenant_message_delete para 404", async () => {
    deleteErrorArg = { message: "cross_tenant_message_delete" };
    const response = await call();
    expect(response.status).toBe(404);
  });

  it("mapeia already_locally_deleted para 409", async () => {
    deleteErrorArg = { message: "already_locally_deleted" };
    const response = await call();
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("already_locally_deleted");
  });

  it("rejeita identificador inválido", async () => {
    const response = await DELETE(
      new NextRequest(`${SITE}/api/conversations/${CONV_ID}/messages/nao-uuid`, {
        method: "DELETE",
        headers: { origin: SITE, "x-whatsapp-connection-id": CONN_ID },
      }),
      { params: Promise.resolve({ id: CONV_ID, messageId: "nao-uuid" }) },
    );
    expect(response.status).toBe(400);
  });
});
