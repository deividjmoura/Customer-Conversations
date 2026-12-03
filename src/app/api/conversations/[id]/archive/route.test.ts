import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireMemberRequest: mocks.guard }));
import { PATCH } from "./route";
const id = "11111111-1111-4111-8111-111111111111";
const connection = "22222222-2222-4222-8222-222222222222";
function call(body: unknown = { archived: true }, connectionId: string | null = connection) {
  return PATCH(new NextRequest(`https://app.test/api/conversations/${id}/archive`, {
    method: "PATCH", headers: { "content-type": "application/json", ...(connectionId ? { "x-whatsapp-connection-id": connectionId } : {}) }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue({ ok: true, supabase: { rpc: mocks.rpc } });
  mocks.rpc.mockResolvedValue({ data: { conversation_id: id, archived_at: "2026-12-03T12:00:00Z" }, error: null });
});
describe("archive API", () => {
  it("requires the existing authenticated same-origin guard", async () => {
    mocks.guard.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await call()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("requires explicit connection and boolean, never guesses", async () => {
    expect((await call({ archived: true }, null)).status).toBe(400);
    expect((await call({ archived: "true" })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("archives and restores through the ID-scoped invoker RPC", async () => {
    for (const archived of [true, false]) {
      expect((await call({ archived })).status).toBe(200);
      expect(mocks.rpc).toHaveBeenLastCalledWith("set_conversation_archived", { p_conversation_id: id, p_connection_id: connection, p_archived: archived });
    }
  });
  it("returns not-found for another organization's or another connection's conversation", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "conversation_not_found" } });
    expect((await call()).status).toBe(404);
  });
});
