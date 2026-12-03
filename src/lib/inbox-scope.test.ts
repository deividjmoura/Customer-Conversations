import { describe, expect, it } from "vitest";
import { getDemoDashboardData } from "./data/demo-data";
import { DEFAULT_FILTERS, filterConversations, summarizeBoard } from "./design";
import { inboxPreferenceKey, inboxUrl, resolveConnectionId, scopeConversations } from "./inbox-scope";

const demo = getDemoDashboardData();
const connections = Array.from({ length: 25 }, (_, i) => ({ ...demo.connections[0], id: `conn-${i}`, connection_status: i === 8 ? "connected" as const : "disconnected" as const }));
const sameGroup = [
  { ...demo.conversations[0], id: "a", whatsapp_connection_id: "conn-1", chat_jid: "123@g.us", unread_count: 2 },
  { ...demo.conversations[0], id: "b", whatsapp_connection_id: "conn-8", chat_jid: "123@g.us", unread_count: 7 },
  { ...demo.conversations[0], id: "archived", whatsapp_connection_id: "conn-1", archived_at: "2026-12-03T12:00:00Z" },
];
describe("ID-scoped inbox", () => {
  it("chooses saved ID, then connected, then first; never all", () => {
    expect(resolveConnectionId(connections, "conn-21")).toBe("conn-21");
    expect(resolveConnectionId(connections, "deleted")).toBe("conn-8");
    expect(resolveConnectionId(connections.map((c) => ({ ...c, connection_status: "disconnected" })))).toBe("conn-0");
    expect(resolveConnectionId([])).toBeNull();
  });
  it("isolates the same group/contact, unread counters and searches", () => {
    const a = scopeConversations(sameGroup, "conn-1");
    const b = scopeConversations(sameGroup, "conn-8");
    expect(a.map((c) => c.id)).toEqual(["a"]);
    expect(b.map((c) => c.id)).toEqual(["b"]);
    expect(summarizeBoard(a).unreadMessages).toBe(2);
    expect(summarizeBoard(b).unreadMessages).toBe(7);
    expect(filterConversations(a, { ...DEFAULT_FILTERS, search: sameGroup[0].customer_name }).map((c) => c.id)).toEqual(["a"]);
  });
  it("includes empty registered connections and keeps archives separate", () => {
    expect(resolveConnectionId(connections, "conn-24")).toBe("conn-24");
    expect(scopeConversations(sameGroup, "conn-24")).toEqual([]);
    expect(scopeConversations(sameGroup, "conn-1", true).map((c) => c.id)).toEqual(["archived"]);
    expect(scopeConversations(sameGroup, null)).toEqual([]);
  });
  it("persists by user and routes notification scope before selecting a chat", () => {
    expect(inboxPreferenceKey("alice")).not.toBe(inboxPreferenceKey("bob"));
    expect(inboxUrl("conn-8", "b", true)).toBe("/dashboard?connection=conn-8&conversation=b&archived=1");
  });
});
