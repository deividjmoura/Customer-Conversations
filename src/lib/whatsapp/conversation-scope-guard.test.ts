import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { guardConversationScope } from "./conversation-scope-guard";
const connection = "22222222-2222-4222-8222-222222222222";
function database(data: unknown = null, error: unknown = null) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data, error }) };
  return { query, client: { from: vi.fn(() => query) } as unknown as SupabaseClient };
}
describe("expected scope on inbox actions (send/read/media/forward/history)", () => {
  it("rejects another connection before any action RPC", async () => {
    const { client, query } = database();
    const response = await guardConversationScope(new Request("https://app.test", { headers: { "x-whatsapp-connection-id": connection } }), client, "conversation");
    expect(response?.status).toBe(409);
    expect(query.eq).toHaveBeenCalledWith("id", "conversation");
    expect(query.eq).toHaveBeenCalledWith("whatsapp_connection_id", connection);
  });
  it("allows only the matching RLS-visible conversation; fails closed on query errors", async () => {
    const request = new Request("https://app.test", { headers: { "x-whatsapp-connection-id": connection } });
    expect(await guardConversationScope(request, database({ id: "c" }).client, "c")).toBeNull();
    expect((await guardConversationScope(request, database(null, {}).client, "c"))?.status).toBe(409);
  });
  it("validates IDs and preserves the existing API contract for legacy clients", async () => {
    const { client } = database();
    expect((await guardConversationScope(new Request("https://app.test", { headers: { "x-whatsapp-connection-id": "all" } }), client, "c"))?.status).toBe(400);
    expect(await guardConversationScope(new Request("https://app.test"), client, "c")).toBeNull();
  });
});
