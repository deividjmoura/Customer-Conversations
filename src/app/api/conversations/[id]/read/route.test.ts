import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { memberGuardMock } = vi.hoisted(() => ({ memberGuardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireMemberRequest: memberGuardMock }));

import { POST } from "./route";

const SITE = "https://customer-conversations.example";
const supabase = { rpc: vi.fn() };

function call(id = "conversation-1") {
  return POST(
    new NextRequest(`${SITE}/api/conversations/${id}/read`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: "{}",
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/conversations/[id]/read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    memberGuardMock.mockResolvedValue({ ok: true, supabase, userId: "user-1" });
    supabase.rpc.mockResolvedValue({ data: { unread_count: 0 }, error: null });
  });

  it("zera o contador via RPC escopada por organização", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversationId: "conversation-1", unreadCount: 0 });
    expect(supabase.rpc).toHaveBeenCalledWith("mark_conversation_read", {
      p_conversation_id: "conversation-1",
    });
  });

  it("traduz conversa inexistente", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "conversation_not_found" } });
    expect((await call("missing")).status).toBe(404);
  });

  it("não expõe detalhes internos em falhas genéricas", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "permission denied for table" } });
    const response = await call();
    expect(response.status).toBe(500);
    expect((await response.json()).error).not.toContain("permission denied");
  });
});
