import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoDashboardData } from "./demo-data";
const mocks = vi.hoisted(() => ({ cookie: vi.fn(), client: vi.fn(), overview: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.cookie }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/supabase/config", () => ({ getDataMode: () => "supabase" }));
vi.mock("./connections", () => ({ getConnectionOverview: mocks.overview }));
import { getDashboardData } from "./conversations";

describe("server inbox query + user preference", () => {
  const demo = getDemoDashboardData();
  const connA = demo.connections[0].id;
  const connB = "33333333-3333-4333-8333-333333333333";
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookie.mockReturnValue(undefined);
    mocks.overview.mockResolvedValue({ connections: [demo.connections[0], { ...demo.connections[0], id: connB }], serviceAvailable: true });
    mocks.client.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "alice", email: "alice@example.test" } } }) },
      from: (table: string) => {
        const result = { data: table === "profiles" ? { role: "admin", organization_id: "org" } : [], error: null };
        const chain = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), single: vi.fn().mockResolvedValue(result), then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
        if (table === "conversations") { calls.eq = chain.eq; calls.in = chain.in; calls.is = chain.is; calls.not = chain.not; calls.limit = chain.limit; }
        return chain;
      },
    });
  });
  it("preserves the existing PostgREST row ceiling instead of truncating the inbox at 200", async () => {
    await getDashboardData();
    expect(calls.limit).toHaveBeenCalledWith(1_000);
  });
  it("starts on connected, not mixed, and queries only the inbox", async () => {
    const data = await getDashboardData();
    expect(data?.selectedConnectionId).toBe(connA);
    expect(calls.eq).toHaveBeenCalledWith("whatsapp_connection_id", connA);
    expect(calls.is).toHaveBeenCalledWith("archived_at", null);
    expect(calls.limit).toHaveBeenCalledWith(1, { referencedTable: "messages" });
    expect(mocks.cookie).toHaveBeenCalledWith("cc-inbox-alice");
  });
  it("restores the user's valid saved choice including an empty connection", async () => {
    mocks.cookie.mockReturnValue({ value: connB });
    const data = await getDashboardData();
    expect(data?.selectedConnectionId).toBe(connB);
    expect(data?.conversations).toEqual([]);
    expect(data?.connections).toHaveLength(2);
    expect(calls.eq).toHaveBeenCalledWith("whatsapp_connection_id", connB);
  });
  it("explicit navigation overrides the preference, archive stays in the database predicate", async () => {
    mocks.cookie.mockReturnValue({ value: connB });
    expect((await getDashboardData({ connectionId: connA, archived: true }))?.selectedConnectionId).toBe(connA);
    expect(calls.not).toHaveBeenCalledWith("archived_at", "is", null);
  });
  it.each(["multiple", "all"] as const)("pushes %s scope IDs into the database query without disabling RLS", async (mode) => {
    const data = await getDashboardData({ phoneScope: { mode, connectionIds: mode === "all" ? [] : [connA, connB, "other-tenant"] } });
    expect(calls.in).toHaveBeenCalledWith("whatsapp_connection_id", [connA, connB]);
    expect(data?.phoneScope?.mode).toBe(mode);
    expect(calls.is).toHaveBeenCalledWith("archived_at", null);
  });
  it("explicit single scope aligns the existing connection context with its selected ID", async () => {
    const data = await getDashboardData({ phoneScope: { mode: "single", connectionIds: [connB] } });
    expect(data?.selectedConnectionId).toBe(connB);
    expect(calls.eq).toHaveBeenCalledWith("whatsapp_connection_id", connB);
  });
  it("empty/unauthorized restricted scope never falls back to all or the primary inbox", async () => {
    await getDashboardData({ phoneScope: { mode: "multiple", connectionIds: ["other-tenant"] } });
    expect(calls.eq).toHaveBeenCalledWith("whatsapp_connection_id", "00000000-0000-0000-0000-000000000000");
  });
  it("does not trust a deleted or foreign connection cookie", async () => {
    mocks.cookie.mockReturnValue({ value: "other-tenant" });
    expect((await getDashboardData())?.selectedConnectionId).toBe(connA);
  });
  it("applies bounded conversation page limit, embeds tag links, and strips admin telemetry for non-admin members", async () => {
    mocks.client.mockResolvedValueOnce({
      auth: { getUser: async () => ({ data: { user: { id: "bob", email: "bob@example.test" } } }) },
      from: (table: string) => {
        const result = {
          data:
            table === "profiles"
              ? { role: "member", organization_id: "org" }
              : table === "conversations"
                ? [
                    {
                      id: "c1",
                      organization_id: "org",
                      status: "open",
                      unread_count: 1,
                      last_message_at: "2026-12-04T12:00:00Z",
                      created_at: "2026-12-04T12:00:00Z",
                      updated_at: "2026-12-04T12:00:00Z",
                      whatsapp_connection_id: connA,
                      archived_at: null,
                      customers: { name: "Ana", phone_number: "+5547999999999", avatar_url: null },
                      sellers: { id: "s1", name: "Vendedor", avatar_url: null },
                      whatsapp_connections: { phone_number: "+5547988888888", account_type: "business", connection_status: "connected" },
                      messages: [],
                      conversation_tag_links: [{ tag_id: "tag-1" }, { tag_id: "tag-2" }],
                    },
                  ]
                : [],
          error: null,
        };
        const chain = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue(result),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
        };
        if (table === "conversations") calls.limit = chain.limit;
        return chain;
      },
    });

    const data = await getDashboardData({ conversationLimit: 120 });
    expect(calls.limit).toHaveBeenCalledWith(120);
    expect(data?.isAdmin).toBe(false);
    expect(data?.serviceAvailable).toBe(false);
    expect(data?.connections[0]?.service_connected).toBeNull();
    expect(data?.conversations[0]?.tag_ids).toEqual(["tag-1", "tag-2"]);
  });
});
