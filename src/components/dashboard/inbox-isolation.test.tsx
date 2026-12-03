// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { getDemoDashboardData, getDemoMessages } from "@/lib/data/demo-data";
import { inboxPresentationKey } from "@/lib/inbox-presentation";
import type { DashboardData, Message } from "@/lib/types";
import type { ConversationPanel } from "./conversation-panel";
const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
  fetch: vi.fn(), desktop: vi.fn(), read: vi.fn(), unsub: vi.fn(),
  handlers: new Map<string, { options: Record<string, string>; callback: (payload: unknown) => void }>(),
  streams: new Map<string, (message: Message) => void>(),
  panels: new Map<string, ComponentProps<typeof ConversationPanel>>(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({
  channel: () => {
    const channel = { on: (_type: string, options: Record<string, string>, callback: (payload: unknown) => void) => { mocks.handlers.set(options.table, { options, callback }); return channel; }, subscribe: () => channel };
    return channel;
  }, removeChannel: vi.fn(),
}) }));
vi.mock("@/lib/whatsapp/realtime", () => ({ subscribeConversationRealtime: (_client: unknown, id: string, onInsert: (message: Message) => void) => {
  mocks.streams.set(id, onInsert); return mocks.unsub;
} }));
vi.mock("@/lib/whatsapp/mark-conversation-read", () => ({ markConversationRead: mocks.read }));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/notifications")>(),
  getBrowserNotificationPermission: () => "granted", playNotificationChime: vi.fn(), showDesktopNotification: mocks.desktop,
}));
vi.mock("./conversation-panel", () => ({ ConversationPanel: (props: ComponentProps<typeof ConversationPanel>) => {
  mocks.panels.set(props.conversation.id, props);
  return <section data-chat={props.conversation.id}>
    {props.conversation.customer_name}
    <button onClick={props.onMinimize}>minimize {props.conversation.id}</button>
    <button onClick={props.onToggleSplit}>split {props.conversation.id}</button>
    <button onClick={props.onToggleInfo}>info {props.conversation.id}</button>
  </section>;
} }));
import { DashboardShell } from "./dashboard-shell";
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const demo = getDemoDashboardData();
const A = demo.connections[0].id;
const B = "33333333-3333-4333-8333-333333333333";
function fixture(): DashboardData {
  return { ...demo, mode: "supabase", selectedConnectionId: A, preferenceKey: "cc-inbox-alice", connections: Array.from({ length: 25 }, (_, i) => ({ ...demo.connections[0], id: i === 0 ? A : i === 1 ? B : `empty-${i}`, seller_name: `Equipe ${i}` })), conversations: [
    { ...demo.conversations[0], id: "a", customer_name: "Shared group", whatsapp_connection_id: A, unread_count: 2 },
    { ...demo.conversations[0], id: "a2", customer_name: "Second A", whatsapp_connection_id: A, unread_count: 0 },
    { ...demo.conversations[0], id: "b", customer_name: "Private B", whatsapp_connection_id: B, unread_count: 50 },
  ] };
}
let root: Root;
let container: HTMLDivElement;
async function render(data = fixture(), initial: string | null = null) {
  await act(async () => { root.render(<DashboardShell key={`${data.selectedConnectionId}:${data.archived}:${initial}`} data={data} initialConversationId={initial} />); });
}
async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
async function changeConnection(value: string) {
  const select = container.querySelector<HTMLSelectElement>("#inbox-connection")!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.handlers.clear(); mocks.panels.clear(); mocks.streams.clear(); localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("fetch", mocks.fetch); vi.stubGlobal("crypto", webcrypto);
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ messages: [], hasMore: false, accepted: true })));
  mocks.read.mockResolvedValue(0);
  mocks.desktop.mockReturnValue({ close: vi.fn() });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });

describe("inbox lifecycle isolation", () => {
  it("renders 25 registered connections, only A's cards/counters and no redundant suffix", async () => {
    await render();
    expect(container.querySelectorAll("#inbox-connection option")).toHaveLength(25);
    expect(container.textContent).toContain("2 não lidas");
    expect(container.textContent).not.toContain("50 não lidas");
    expect(container.textContent).not.toContain("Private B");
    expect(container.querySelector("article")?.textContent).not.toContain("···");
    expect(mocks.handlers.get("conversations")?.options.filter).toBe(`whatsapp_connection_id=eq.${A}`);
  });
  it("clears selection, split panels, side panel and minimized dock immediately on switching, blocks stale sends/reads", async () => {
    await render();
    await click(container.querySelector("article button:nth-child(2)"));
    const staleSend = mocks.panels.get("a")!.onSendMessage!;
    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "minimize a")!);
    await click(Array.from(container.querySelectorAll("article")).find((a) => a.textContent?.includes("Second A"))?.querySelector("button:nth-child(2)") ?? null);
    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "split a2")!);
    expect(container.querySelectorAll("[data-chat]")).toHaveLength(2);
    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "info a2")!);
    const readCount = mocks.read.mock.calls.length;
    await changeConnection(B);
    expect(container.querySelectorAll("[data-chat]")).toHaveLength(0);
    expect(container.querySelector('[aria-label="Conversas abertas"]')).toBeNull();
    expect(container.querySelector("#customer-info-drawer")).toBeNull();
    expect(document.cookie).toContain(`cc-inbox-alice=${B}`);
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/dashboard?connection=${B}`);
    await expect(staleSend("stale text")).rejects.toThrow("Conversa fora");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(mocks.read).toHaveBeenCalledTimes(readCount);
    await render({ ...fixture(), selectedConnectionId: B });
    expect(container.textContent).toContain("Private B");
    expect(container.textContent).not.toContain("Shared group");
    expect(container.querySelectorAll("[data-chat]")).toHaveLength(0);
    expect(mocks.unsub).toHaveBeenCalled();
  });
  it("shows a useful empty inbox, keeps selector accessible at mobile and desktop widths", async () => {
    for (const width of [375, 1440]) {
      Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
      await render({ ...fixture(), selectedConnectionId: "empty-24" });
      expect(container.querySelector("#inbox-connection")).not.toBeNull();
      expect(container.querySelectorAll("article")).toHaveLength(0);
      expect(container.textContent).toContain("Nenhuma conversa");
      expect(container.textContent).toContain("0 conversas");
    }
  });
  it("keeps foreign realtime out of the board and opens its notification in the correct inbox", async () => {
    await render();
    const origin = fixture().conversations[2];
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(url.endsWith("/scope") ? origin : { messages: [] })));
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { id: "foreign-message", conversation_id: "b", direction: "inbound", source: "live", content: "event" } }); });
    expect(container.textContent).not.toContain("Private B");
    expect(mocks.read).not.toHaveBeenCalledWith("b", expect.anything(), expect.anything());
    expect(mocks.desktop).toHaveBeenCalled();
    const notification = mocks.desktop.mock.calls[0][0];
    expect(notification.title).toContain(origin.seller_name);
    await act(async () => { notification.onClick(); });
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/dashboard?connection=${B}&conversation=b`);
    expect(container.querySelectorAll("article")).toHaveLength(0);
  });
  it("archives via scoped persistent API, removes the card and restores in the archived inbox", async () => {
    await render();
    await click(container.querySelector('[aria-label="Mais opções de Shared group"]'));
    await click(Array.from(container.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Arquivar conversa") ?? null);
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/a/archive", expect.objectContaining({ method: "PATCH", headers: expect.objectContaining({ "x-whatsapp-connection-id": A }), body: JSON.stringify({ archived: true }) }));
    expect(Array.from(container.querySelectorAll("article")).some((a) => a.textContent?.includes("Shared group"))).toBe(false);
    const archivedData = { ...fixture(), archived: true, conversations: [{ ...fixture().conversations[0], archived_at: "2026-12-03T12:00:00Z" }] };
    await render(archivedData);
    await click(container.querySelector('[aria-label="Mais opções de Shared group"]'));
    await click(Array.from(container.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Restaurar conversa") ?? null);
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/conversations/a/archive", expect.objectContaining({ body: JSON.stringify({ archived: false }) }));
  });
  it("sends and marks read with the selected connection ID", async () => {
    await render(fixture(), "a");
    expect(mocks.read).toHaveBeenCalledWith("a", mocks.fetch, A);
    await act(async () => { await mocks.panels.get("a")!.onSendMessage!("hello"); });
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/a/messages", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "x-whatsapp-connection-id": A }) }));
  });
  it("persists pin/mute per user + connection and suppresses muted foreign notifications", async () => {
    await render();
    await click(container.querySelector('[aria-label="Mais opções de Second A"]'));
    await click(Array.from(container.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent?.startsWith("Fixar")) ?? null);
    expect(container.querySelector("article")?.textContent).toContain("Second A");
    expect(JSON.parse(localStorage.getItem(inboxPresentationKey("cc-inbox-alice", A))!)).toEqual({ pinned: ["a2"], muted: [] });
    const foreignKey = inboxPresentationKey("cc-inbox-alice", B);
    localStorage.setItem(foreignKey, JSON.stringify({ pinned: [], muted: ["b"] }));
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(fixture().conversations[2])));
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { id: "muted-b-message", conversation_id: "b", direction: "inbound", source: "live", content: "muted" } }); });
    expect(mocks.desktop).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(foreignKey)!)).toEqual({ pinned: [], muted: ["b"] });
  });
  it("marks unread via scoped API, then closes the active chat to avoid immediate auto-read", async () => {
    await render(fixture(), "a");
    await click(container.querySelector('[aria-label="Mais opções de Shared group"]'));
    await click(Array.from(container.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Marcar como não lida") ?? null);
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/a/status", expect.objectContaining({ method: "PATCH", headers: expect.objectContaining({ "x-whatsapp-connection-id": A }), body: JSON.stringify({ markUnread: true }) }));
    expect(container.querySelector('[data-chat="a"]')).toBeNull();
    expect(container.querySelector('article')?.textContent).toContain("Shared group");
  });

  it("does not auto-read an open background/hidden split pane on inbound realtime", async () => {
    await render(fixture(), "a");
    await click(Array.from(container.querySelectorAll("article")).find((a) => a.textContent?.includes("Second A"))?.querySelector("button:nth-child(2)") ?? null);
    mocks.read.mockClear();
    const sample = getDemoMessages(demo.conversations[0].id)[0];
    await act(async () => { mocks.streams.get("a")!({ ...sample, id: "hidden-inbound", conversation_id: "a", direction: "inbound", source: "live" }); });
    expect(mocks.read).not.toHaveBeenCalled();
    await act(async () => { mocks.streams.get("a2")!({ ...sample, id: "active-inbound", conversation_id: "a2", direction: "inbound", source: "live" }); });
    expect(mocks.read).toHaveBeenCalledWith("a2", mocks.fetch, A);
  });

});
