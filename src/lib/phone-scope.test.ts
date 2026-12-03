import { describe, expect, it } from "vitest";
import { createPhoneEventGate, isEventInPhoneScope, normalizePhoneScope, phoneScopeFromParams, type PhoneScope } from "./phone-scope";

const A = "connection-a", B = "connection-b", C = "connection-c";
const ids = [A, B, C];
const single: PhoneScope = { mode: "single", connectionIds: [A] };
const multiple: PhoneScope = { mode: "multiple", connectionIds: [A, B] };
const all: PhoneScope = { mode: "all", connectionIds: [] };
const event = { conversation_id: "chat-a", origin_connection_id: A };
const origin = { id: "chat-a", whatsapp_connection_id: A };

function memoryStorage() {
  const rows = new Map<string, string>();
  return { getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value); } };
}

describe("phone scope — centralized event policy", () => {
  it.each([
    [single, A, true], [single, B, false], [multiple, C, false], [multiple, B, true],
    [all, A, true], [all, B, true], [all, C, true], [all, "outside-tenant", false],
  ] as const)("%j / connection %s => %s", (scope, connectionId, expected) => {
    expect(isEventInPhoneScope(scope, { conversation_id: "chat", origin_connection_id: connectionId },
      { id: "chat", whatsapp_connection_id: connectionId }, ids)).toBe(expected);
  });

  it("does not infer missing/contradictory provenance, even in all mode", () => {
    expect(isEventInPhoneScope(all, event, null, ids)).toBe(false);
    expect(isEventInPhoneScope(all, event, { ...origin, id: "other-chat" }, ids)).toBe(false);
    expect(isEventInPhoneScope(all, event, { ...origin, whatsapp_connection_id: B }, ids)).toBe(false);
    expect(isEventInPhoneScope(all, event, { ...origin, whatsapp_connection_id: "" }, ids)).toBe(false);
    // Legacy message without explicit provenance can use ONLY reliable conversation metadata.
    expect(isEventInPhoneScope(single, { conversation_id: "chat-a" }, origin, ids)).toBe(true);
    expect(isEventInPhoneScope(single, { conversation_id: "chat-a", origin_connection_id: "" }, origin, ids)).toBe(false);
  });

  it("normalizes scope order/duplicates; empty or malformed input never broadens selection", () => {
    expect(normalizePhoneScope({ mode: "multiple", connectionIds: [B, A, B] })).toEqual(multiple);
    for (const scope of [
      { mode: "single", connectionIds: [] }, { mode: "single", connectionIds: [A, B] },
      { mode: "multiple", connectionIds: [] }, { mode: "invalid", connectionIds: [A] }, {}, null,
    ]) expect(isEventInPhoneScope(scope as PhoneScope, event, origin, ids)).toBe(false);
  });

  it("adapts dashboard URL parameters without broadening malformed/legacy scopes", () => {
    expect(phoneScopeFromParams({})).toBeUndefined();
    expect(phoneScopeFromParams({ mode: "all" })).toEqual(all);
    expect(phoneScopeFromParams({ mode: "single", connectionIds: A })).toEqual(single);
    expect(phoneScopeFromParams({ mode: "multiple", connectionIds: `${B},${A}` })).toEqual(multiple);
    for (const params of [{ mode: "unknown" }, { connectionIds: A }, { mode: ["all"] }, { mode: "all", connectionIds: [A] }]) {
      expect(isEventInPhoneScope(phoneScopeFromParams(params)!, event, origin, ids)).toBe(false);
    }
  });

  it("fences asynchronous work across fast A -> B -> A switches", () => {
    const gate = createPhoneEventGate({ scope: single, authorizedIds: ids });
    const token = gate.token();
    gate.update({ mode: "single", connectionIds: [B] }, ids);
    expect(gate.allows(event, origin, token)).toBe(false);
    gate.update(single, ids);
    expect(gate.allows(event, origin, token)).toBe(false);
    expect(gate.allows(event, origin)).toBe(true);
  });

  it("unchanged canonical scope does not invalidate valid work; connection removal does", () => {
    const gate = createPhoneEventGate({ scope: multiple, authorizedIds: ids });
    const token = gate.token();
    gate.update({ mode: "multiple", connectionIds: [B, A, B] }, [C, B, A]);
    expect(gate.allows(event, origin, token)).toBe(true);
    gate.update(multiple, [B, C]);
    expect(gate.allows(event, origin, token)).toBe(false);
    expect(gate.allows(event, origin)).toBe(false);
  });

  it("deduplicates concurrent channels/reconnect/remount in the same user/tab, not another user", () => {
    const storage = memoryStorage();
    const make = (user: string) => createPhoneEventGate({ scope: all, authorizedIds: ids, storage, storageKey: user });
    const alice = make("alice");
    expect(alice.claim("message-1", "chat-a")).toBe(true);
    expect(alice.claim("message-1", "chat-a")).toBe(false);
    const restored = make("alice");
    expect(restored.claim("message-1", "chat-a")).toBe(false);
    expect(make("bob").claim("message-1", "chat-a")).toBe(true);
    alice.update({ mode: "single", connectionIds: [B] }, ids);
    expect(restored.allows(event, origin)).toBe(true);
  });

  it("two concurrent interface users cannot change each other's selection", () => {
    const alice = createPhoneEventGate({ scope: single, authorizedIds: ids });
    const bob = createPhoneEventGate({ scope: { mode: "single", connectionIds: [B] }, authorizedIds: ids });
    alice.update(all, ids);
    expect(alice.allows(event, origin)).toBe(true);
    expect(bob.allows(event, origin)).toBe(false);
    bob.update(single, ids);
    alice.update({ mode: "single", connectionIds: [C] }, ids);
    expect(bob.allows(event, origin)).toBe(true);
  });

  it("blocked/corrupt storage keeps in-memory dedup and bounded storage retains no content", () => {
    const gate = createPhoneEventGate({ scope: all, authorizedIds: ids,
      storage: { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }, storageKey: "alice" });
    expect(gate.claim("one", "chat-a")).toBe(true);
    expect(gate.claim("one", "chat-a")).toBe(false);
    const storage = memoryStorage();
    storage.setItem("alice", "not-json");
    const bounded = createPhoneEventGate({ scope: all, authorizedIds: ids, storage, storageKey: "alice" });
    for (let i = 0; i < 2005; i++) bounded.claim(`id-${i}`, "chat-a");
    const saved = JSON.parse(storage.getItem("alice")!);
    expect(saved).toHaveLength(2000);
    expect(saved[0]).toBe(JSON.stringify(["chat-a", "id-5"]));
  });

  it("inactive/disposed sessions refuse claims and event effects", () => {
    const gate = createPhoneEventGate({ scope: single, authorizedIds: ids });
    gate.setActive(false);
    expect(gate.claim("late", "chat-a")).toBe(false);
    expect(gate.allows(event, origin)).toBe(false);
  });
});
