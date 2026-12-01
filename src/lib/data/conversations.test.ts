import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    rpc: vi.fn(),
    from: vi.fn(),
  };
  return { createClientMock: vi.fn(), supabaseMock: supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getDataMode: () => "supabase" }));
vi.mock("./demo-data", () => ({ getDemoDashboardData: vi.fn(), getDemoMessages: vi.fn() }));

import { getConversationMessages } from "./conversations";

describe("getConversationMessages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supabaseMock.rpc.mockResolvedValue({ error: { message: "audit unavailable" } });
    supabaseMock.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [{ id: "message-1" } as unknown as Message], error: null }),
        }),
      }),
    });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("retorna mensagens mesmo quando a RPC de auditoria retorna erro", async () => {
    const result = await getConversationMessages("conversation-1");
    expect(result.error).toBeNull();
    expect(result.messages).toHaveLength(1);
    expect(supabaseMock.rpc).toHaveBeenCalledWith("record_admin_access", {
      p_conversation_id: "conversation-1",
      p_action: "view",
    });
  });

  it("retorna mensagens mesmo quando a chamada de auditoria lança exceção", async () => {
    supabaseMock.rpc.mockRejectedValueOnce(new Error("network failure"));
    const result = await getConversationMessages("conversation-2");
    expect(result.error).toBeNull();
    expect(result.messages).toHaveLength(1);
  });
});
