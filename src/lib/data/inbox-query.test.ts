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
});
