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
  fetch: vi.fn(), desktop: vi.fn(), chime: vi.fn(), read: vi.fn(), unsub: vi.fn(),
  handlers: new Map<string, { options: Record<string, string>; callback: (payload: unknown) => void }>(),
  conversationHandlers: new Map<string, { options: Record<string, string>; callback: (payload: unknown) => void }>(),
  statusHandlers: new Map<string, (status: string) => void>(),
  panels: new Map<string, ComponentProps<typeof ConversationPanel>>(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({
  channel: (name: string) => {
    const channel = {
      on: (_type: string, options: Record<string, string>, callback: (payload: unknown) => void) => {
        const entry = { options, callback };
        if (name === "dashboard:conversations") mocks.handlers.set(options.table, entry);
        else mocks.conversationHandlers.set(`${name}:${options.event}`, entry);
        return channel;
      },
      subscribe: (onStatus?: (status: string) => void) => {
        if (onStatus) {
          mocks.statusHandlers.set(name, onStatus);
          onStatus("SUBSCRIBED");
        }
        return channel;
      },
    };
    return channel;
  }, removeChannel: mocks.unsub,
}) }));
vi.mock("@/lib/whatsapp/mark-conversation-read", () => ({ markConversationRead: mocks.read }));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/notifications")>(),
  getBrowserNotificationPermission: () => "granted", playNotificationChime: mocks.chime, showDesktopNotification: mocks.desktop,
}));
vi.mock("./conversation-panel", () => ({ ConversationPanel: (props: ComponentProps<typeof ConversationPanel>) => {
  mocks.panels.set(props.conversation.id, props);
  return <section data-chat={props.conversation.id}>
    {props.conversation.customer_name}
    <button onClick={props.onMinimize}>minimize {props.conversation.id}</button>
    <button onClick={props.onToggleSplit}>split {props.conversation.id}</button>
    <button onClick={props.onToggleInfo}>info {props.conversation.id}</button>
    <button onClick={props.onClose}>close {props.conversation.id}</button>
  </section>;
} }));
vi.mock("./SettingsPage", () => ({
  SettingsPage: (props: import("./SettingsPage").SettingsPageProps) => props.open ? (
    <section role="dialog" aria-label="Configurações de teste">
      <nav aria-label="Seções de configurações" />
      <label><input type="radio" name="phone-scope" checked={props.phoneScope.mode === "all"} onChange={() => props.onPhoneScopeChange({ mode: "all", connectionIds: [] })} />Todos os números</label>
      {props.connections.map((connection) => (
        <label key={connection.id}>
          <input type="checkbox" data-connection-id={connection.id} checked={props.phoneScope.mode !== "all" && props.phoneScope.connectionIds.includes(connection.id)}
            onChange={(event) => {
              const next = event.target.checked
                ? [...(props.phoneScope.mode === "all" ? [] : props.phoneScope.connectionIds), connection.id]
                : props.phoneScope.connectionIds.filter((id) => id !== connection.id);
              if (next.length) props.onPhoneScopeChange({ mode: next.length === 1 ? "single" : "multiple", connectionIds: next });
            }} />
          {connection.phone_number}
        </label>
      ))}
      <span>{props.phoneScope.mode === "all" ? "Todos selecionados" : `${props.phoneScope.connectionIds.length} selecionado(s)`}</span>
    </section>
  ) : null,
}));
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
async function render(data = fixture(), initial: string | null = null, phoneScope?: import("@/lib/phone-scope").PhoneScope) {
  await act(async () => { root.render(<DashboardShell key={`${data.selectedConnectionId}:${data.archived}:${initial}:${JSON.stringify(phoneScope ?? data.phoneScope)}`} data={data} initialConversationId={initial} phoneScope={phoneScope} />); });
}
async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
async function openSettings() {
  if (container.querySelector('[aria-label="Seções de configurações"]')) return;
  await click(container.querySelector('button[aria-label="Configurações"]'));
}
async function changeConnection(value: string) {
  await openSettings();
  const target = container.querySelector<HTMLInputElement>(`input[data-connection-id="${value}"]`)!;
  if (!target.checked) await act(async () => { target.click(); });
  const current = container.querySelector<HTMLInputElement>('input[type="checkbox"]:checked');
  if (current && current.dataset.connectionId !== value) await act(async () => { current.click(); });
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.handlers.clear(); mocks.conversationHandlers.clear(); mocks.statusHandlers.clear(); mocks.panels.clear(); localStorage.clear(); sessionStorage.clear();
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
  it("renders 25 registered connections and only A's conversations without redundant suffix", async () => {
    await render();
    await openSettings();
    expect(container.querySelectorAll('input[data-connection-id]')).toHaveLength(25);
    expect(container.textContent).toContain("Shared group");
    expect(container.textContent).toContain("Second A");
    expect(container.textContent).not.toContain("Private B");
    expect(container.querySelector("article")?.textContent).not.toContain("···");
    expect(mocks.handlers.get("conversations")).toBeDefined();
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
    
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/dashboard?mode=single&connectionIds=${B}`);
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
      await openSettings();
      expect(container.querySelector('input[name="phone-scope"]')).not.toBeNull();
      expect(container.querySelectorAll("article")).toHaveLength(0);
      expect(container.textContent).toContain("Nenhuma conversa");
      expect(container.textContent).not.toContain("Shared group");
    }
  });
  it("keeps foreign realtime out of the board AND suppresses sound/desktop/refresh", async () => {
    await render();
    const origin = fixture().conversations[2];
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(url.endsWith("/scope") ? origin : { messages: [] })));
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { id: "foreign-message", conversation_id: "b", direction: "inbound", source: "live", content: "event" } }); });
    expect(container.textContent).not.toContain("Private B");
    expect(mocks.read).not.toHaveBeenCalledWith("b", expect.anything(), expect.anything());
    expect(mocks.desktop).not.toHaveBeenCalled();
    expect(mocks.chime).not.toHaveBeenCalled();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    expect(mocks.router.push).not.toHaveBeenCalled();
  });
  it("archives via scoped persistent API, removes the card and restores in the archived inbox", async () => {
    await render();
    await click(container.querySelector('[aria-label="Mais opções de Shared group"]'));
    await click(Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Arquivar conversa") ?? null);
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/a/archive", expect.objectContaining({ method: "PATCH", headers: expect.objectContaining({ "x-whatsapp-connection-id": A }), body: JSON.stringify({ archived: true }) }));
    expect(Array.from(container.querySelectorAll("article")).some((a) => a.textContent?.includes("Shared group"))).toBe(false);
    const archivedData = { ...fixture(), archived: true, conversations: [{ ...fixture().conversations[0], archived_at: "2026-12-03T12:00:00Z" }] };
    await render(archivedData);
    await click(container.querySelector('[aria-label="Mais opções de Shared group"]'));
    await click(Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Restaurar conversa") ?? null);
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
    await click(Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent?.startsWith("Fixar")) ?? null);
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
    await click(Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === "Marcar como não lida") ?? null);
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/a/status", expect.objectContaining({ method: "PATCH", headers: expect.objectContaining({ "x-whatsapp-connection-id": A }), body: JSON.stringify({ markUnread: true }) }));
    expect(container.querySelector('[data-chat="a"]')).toBeNull();
    expect(container.querySelector('article')?.textContent).toContain("Shared group");
  });

  it("does not auto-read an open background/hidden split pane on inbound realtime", async () => {
    await render(fixture(), "a");
    await click(Array.from(container.querySelectorAll("article")).find((a) => a.textContent?.includes("Second A"))?.querySelector("button:nth-child(2)") ?? null);
    mocks.read.mockClear();
    const sample = getDemoMessages(demo.conversations[0].id)[0];
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { ...sample, id: "hidden-inbound", conversation_id: "a", origin_connection_id: A, direction: "inbound", source: "live" } }); });
    expect(mocks.read).not.toHaveBeenCalled();
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { ...sample, id: "active-inbound", conversation_id: "a2", origin_connection_id: A, direction: "inbound", source: "live" } }); });
    expect(mocks.read).toHaveBeenCalledWith("a2", mocks.fetch, A);
  });

});

const C = "empty-2";
const singleA = { mode: "single", connectionIds: [A] } as const;
const both: import("@/lib/phone-scope").PhoneScope = { mode: "multiple", connectionIds: [A, B] };
async function inbound(id: string, connection: string, conversationId = connection === A ? "a" : connection === B ? "b" : "c") {
  await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: {
    id, conversation_id: conversationId, origin_connection_id: connection, direction: "inbound", source: "live", content: "Synthetic incoming",
  } }); });
}
function originsFixture() {
  const data = fixture();
  data.conversations.push({ ...data.conversations[0], id: "c", customer_name: "Private C", whatsapp_connection_id: C });
  mocks.fetch.mockImplementation(async (url: string) => {
    const id = /\/conversations\/([^/]+)\/scope/.exec(url)?.[1];
    return new Response(JSON.stringify(id ? data.conversations.find((row) => row.id === id) ?? {} : { messages: [], hasMore: false, accepted: true }));
  });
  return data;
}

describe("phone scope notification pipeline (no new visual selector)", () => {
  it.each([
    ["single A receives A", { ...singleA, connectionIds: [A] }, A, true],
    ["single A receives B", { ...singleA, connectionIds: [A] }, B, false],
    ["multiple A+B receives C", { ...both, connectionIds: [A, B] }, C, false],
    ["multiple A+B receives B", { ...both, connectionIds: [A, B] }, B, true],
    ["all receives A", { mode: "all" as const, connectionIds: [] }, A, true],
    ["all receives B", { mode: "all" as const, connectionIds: [] }, B, true],
    ["all receives C", { mode: "all" as const, connectionIds: [] }, C, true],
  ])("%s", async (_label, scope, connection, expected) => {
    await render(originsFixture(), null, scope);
    await inbound("matrix", connection);
    expect(mocks.chime).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect(mocks.desktop).toHaveBeenCalledTimes(expected ? 1 : 0);
    if (!expected) expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("opens a B notification without collapsing an A+B inbox to single B", async () => {
    await render(originsFixture(), null, both);
    await inbound("multi-b-click", B);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
    const notification = mocks.desktop.mock.calls[0][0];
    await act(async () => { notification.onClick(); });
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(container.querySelector('[data-chat="b"]')).not.toBeNull();
  });

  it("opens a notification from B inside an A+B scope without narrowing the filter", async () => {
    await render(originsFixture(), null, both);
    await inbound("multi-b-click", B);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
    const notification = mocks.desktop.mock.calls[0][0];
    await act(async () => { notification.onClick(); });
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(container.querySelector('[data-chat="b"]')).not.toBeNull();
  });

  it("blocks delayed origin lookup AND retired subscriptions across A -> B -> A", async () => {
    const data = fixture();
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    mocks.fetch.mockImplementation(() => pending.then(() => new Response(JSON.stringify({ ...data.conversations[0], id: "new-a" }))));
    await render(data, null, { mode: "single", connectionIds: [A] });
    const retired = mocks.handlers.get("messages")!.callback;
    await inbound("delayed-a", A, "new-a");
    await render(data, null, { mode: "single", connectionIds: [B] });
    await render(data, null, { mode: "single", connectionIds: [A] });
    await act(async () => { resolve(); await pending; });
    await act(async () => { retired({ eventType: "INSERT", new: { id: "retired-a", conversation_id: "a", origin_connection_id: A, direction: "inbound", source: "live" } }); });
    expect(mocks.chime).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("deduplicates global/per-chat delivery and replay after route remount/reconnect", async () => {
    await render(fixture(), "a");
    const message = { ...getDemoMessages(demo.conversations[0].id)[0], id: "same-message", conversation_id: "a", direction: "inbound" as const, source: "live" as const, origin_connection_id: A };
    await act(async () => {
      mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: message });
    });
    expect(mocks.chime).toHaveBeenCalledTimes(1);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
    await act(async () => {
      mocks.conversationHandlers.get("conversation:a:INSERT")!.callback({ eventType: "INSERT", new: message });
    });
    expect(mocks.chime).toHaveBeenCalledTimes(1);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
    expect(mocks.panels.get("a")!.messages?.filter((item) => item.id === "same-message")).toHaveLength(1);
    await render(fixture()); // Different route key remounts DashboardShell, same UI user/session.
    await inbound("same-message", A);
    expect(mocks.chime).toHaveBeenCalledTimes(1);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
  });

  it("ignores callbacks from a conversation channel after that chat is closed", async () => {
    await render(fixture(), "a");
    const retired = mocks.conversationHandlers.get("conversation:a:INSERT")!.callback;
    await click(Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "close a") ?? null);
    await act(async () => {
      retired({ eventType: "INSERT", new: { id: "retired-chat-message", conversation_id: "a", direction: "inbound", source: "history" } });
    });
    await click(container.querySelector('article button') ?? null);
    expect(mocks.panels.get("a")!.messages?.some((message) => message.id === "retired-chat-message")).toBe(false);
  });

  it("reconciles the open chat after a Realtime reconnect and removes DELETE/soft-deleted rows", async () => {
    await render(fixture(), "a");
    const status = mocks.statusHandlers.get("conversation:a");
    expect(status).toBeTypeOf("function");
    mocks.fetch.mockClear();
    await act(async () => {
      status!("CHANNEL_ERROR");
      status!("SUBSCRIBED");
    });
    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/conversations/a/messages?limit=50",
      expect.objectContaining({ headers: { "x-whatsapp-connection-id": A } }),
    );

    const sample = { ...getDemoMessages(demo.conversations[0].id)[0], id: "delete-me", conversation_id: "a" };
    await act(async () => {
      mocks.conversationHandlers.get("conversation:a:INSERT")!.callback({ eventType: "INSERT", new: sample });
    });
    expect(mocks.panels.get("a")!.messages?.some((message) => message.id === "delete-me")).toBe(true);
    await act(async () => {
      mocks.conversationHandlers.get("conversation:a:DELETE")!.callback({ eventType: "DELETE", old: { id: "delete-me", conversation_id: "a" } });
    });
    expect(mocks.panels.get("a")!.messages?.some((message) => message.id === "delete-me")).toBe(false);

    await act(async () => {
      mocks.conversationHandlers.get("conversation:a:UPDATE")!.callback({ eventType: "UPDATE", new: { ...sample, locally_deleted_at: "2026-12-08T12:00:00.000Z" } });
    });
    expect(mocks.panels.get("a")!.messages?.some((message) => message.id === "delete-me")).toBe(false);
  });

  it("updating unread totals/polling never fabricates a second live message or alerts on history", async () => {
    const data = fixture();
    await render(data);
    await inbound("real-a", A);
    await render({ ...data, conversations: data.conversations.map((row) => ({ ...row, unread_count: row.unread_count + 10, last_message_at: "2026-12-03T23:00:00Z" })) });
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: { id: "history-a", conversation_id: "a", origin_connection_id: A, direction: "inbound", source: "history" } }); });
    expect(mocks.chime).toHaveBeenCalledTimes(1);
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
  });

  it("never alerts on missing metadata, mismatching conversation ID, conflicting provenance or unauthorized ID (even all)", async () => {
    await render(fixture(), null, { mode: "all", connectionIds: [] });
    for (const origin of [{}, { ...fixture().conversations[0], id: "wrong" }, { id: "unknown", whatsapp_connection_id: "other-tenant" }]) {
      mocks.fetch.mockImplementation(async () => new Response(JSON.stringify(origin)));
      await inbound(`unproven-${JSON.stringify(origin)}`, A, "unknown");
    }
    await inbound("conflicting-provenance", B, "a");
    expect(mocks.chime).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("query failure does not assume the selected number", async () => {
    await render();
    mocks.fetch.mockRejectedValue(new Error("synthetic metadata unavailable"));
    await inbound("failed-origin", A, "new-a");
    expect(mocks.chime).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
  });

  it("global event with conflicting provenance cannot update messages/read or notify", async () => {
    await render(fixture(), "a");
    mocks.read.mockClear();
    const message = { ...getDemoMessages(demo.conversations[0].id)[0], id: "wrong-global-origin", conversation_id: "a", direction: "inbound" as const, source: "live" as const, origin_connection_id: B };
    await act(async () => { mocks.handlers.get("messages")!.callback({ eventType: "INSERT", new: message }); });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.chime).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
  });

  it("another user gets independent scope/dedup and previous-user callbacks cannot fire", async () => {
    const alice = fixture();
    await render(alice, null, { mode: "single", connectionIds: [A] });
    const retired = mocks.handlers.get("messages")!.callback;
    const bob = { ...fixture(), preferenceKey: "cc-inbox-bob", userEmail: "bob@example.test" };
    await render(bob, null, { mode: "single", connectionIds: [B] });
    await act(async () => { retired({ eventType: "INSERT", new: { id: "old-alice", conversation_id: "a", direction: "inbound", source: "live", origin_connection_id: A } }); });
    await inbound("bob-a", A);
    expect(mocks.chime).not.toHaveBeenCalled();
    await inbound("independent", B);
    expect(mocks.chime).toHaveBeenCalledTimes(1);
    await render(alice, null, { mode: "single", connectionIds: [A] });
    await inbound("independent", A);
    expect(mocks.chime).toHaveBeenCalledTimes(2);
  });

  it("mixed inbox sends/reads through each conversation's OWN connection, not the primary selector", async () => {
    await render(fixture(), "b", { mode: "multiple", connectionIds: [A, B] });
    expect(mocks.read).toHaveBeenCalledWith("b", mocks.fetch, B);
    await act(async () => { await mocks.panels.get("b")!.onSendMessage!("hello B"); });
    expect(mocks.fetch).toHaveBeenCalledWith("/api/conversations/b/messages", expect.objectContaining({ headers: expect.objectContaining({ "x-whatsapp-connection-id": B }) }));
  });

  it("foreground selected message plays sound without desktop; excluded message plays neither", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await render(originsFixture());
      await inbound("foreground-a", A);
      await inbound("foreground-b", B);
      expect(mocks.chime).toHaveBeenCalledTimes(1);
      expect(mocks.desktop).not.toHaveBeenCalled();
    } finally { focus.mockRestore(); }
  });

  it("an already queued inbox refresh is discarded when the selection changes", async () => {
    vi.useFakeTimers();
    try {
      const data = fixture();
      await render(data);
      await act(async () => { mocks.handlers.get("conversations")!.callback({ eventType: "UPDATE", new: { id: "a", whatsapp_connection_id: A } }); });
      await render(data, null, { mode: "single", connectionIds: [B] });
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
      expect(mocks.router.refresh).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("scope changes close existing desktop alerts and invalidate their retained click callbacks", async () => {
    const data = originsFixture();
    await render(data, null, { mode: "all", connectionIds: [] });
    await inbound("os-b", B);
    const notification = mocks.desktop.mock.calls[0][0];
    const close = mocks.desktop.mock.results[0].value.close;
    await render(data, null, { mode: "single", connectionIds: [A] });
    expect(close).toHaveBeenCalled();
    await act(async () => { notification.onClick(); });
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it("foreign conversation events never schedule an inbox refresh, selected events do", async () => {
    vi.useFakeTimers();
    try {
      await render();
      await act(async () => { mocks.handlers.get("conversations")!.callback({ eventType: "UPDATE", new: { id: "b", whatsapp_connection_id: B } }); await vi.advanceTimersByTimeAsync(10); });
      expect(mocks.router.refresh).not.toHaveBeenCalled();
      await act(async () => { mocks.handlers.get("conversations")!.callback({ eventType: "INSERT", new: { id: "new-a", whatsapp_connection_id: A } }); await vi.advanceTimersByTimeAsync(10); });
      expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it("selects multiple phones, all phones, then returns to a single phone through the UI", async () => {
    await render();
    await openSettings();
    const phoneB = container.querySelector<HTMLInputElement>(`input[data-connection-id="${B}"]`)!;
    expect(phoneB.checked).toBe(false);
    await act(async () => { phoneB.click(); });
    expect(container.querySelector<HTMLInputElement>(`input[data-connection-id="${A}"]`)?.checked).toBe(true);
    expect(container.querySelector<HTMLInputElement>(`input[data-connection-id="${B}"]`)?.checked).toBe(true);
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/dashboard?mode=multiple&connectionIds=${A}%2C${B}`);

    await act(async () => { container.querySelector<HTMLInputElement>('input[name="phone-scope"]')!.click(); });
    expect(mocks.router.push).toHaveBeenLastCalledWith("/dashboard?mode=all");
    expect(Array.from(container.querySelectorAll<HTMLInputElement>('input[data-connection-id]')).every((input) => !input.checked)).toBe(true);

    const phoneA = container.querySelector<HTMLInputElement>(`input[data-connection-id="${A}"]`)!;
    await act(async () => { phoneA.click(); });
    expect(phoneA.checked).toBe(true);
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/dashboard?mode=single&connectionIds=${A}`);
  });
  it("shows conversations from two selected phones and all authorized phones", async () => {
    await render(fixture(), null, { mode: "multiple", connectionIds: [A, B] });
    expect(container.textContent).toContain("Shared group");
    expect(container.textContent).toContain("Private B");
    await render(fixture(), null, { mode: "all", connectionIds: [] });
    await openSettings();
    expect(container.textContent).toContain("Shared group");
    expect(container.textContent).toContain("Private B");
    expect(container.textContent).toContain("Todos selecionados");
  });

});
