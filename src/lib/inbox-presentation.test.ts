// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { inboxPresentationKey, loadInboxPresentation, parseInboxPresentation } from "./inbox-presentation";

afterEach(() => vi.restoreAllMocks());
describe("browser-only inbox presentation", () => {
  it("partitions users, connections, and unselected inboxes", () => {
    expect(new Set([inboxPresentationKey("alice", "a"), inboxPresentationKey("alice", "b"), inboxPresentationKey("bob", "a"), inboxPresentationKey("alice", null)]).size).toBe(4);
  });
  it.each([null, "broken", "null", "[]", '{"pinned":false}'])("handles invalid data %s", (raw) => {
    expect(parseInboxPresentation(raw)).toEqual({ pinned: [], muted: [] });
  });
  it("validates, bounds and deduplicates lists", () => {
    const parsed = parseInboxPresentation(JSON.stringify({ pinned: ["a", "a", 42, null, "x".repeat(101)], muted: Array.from({ length: 2000 }, (_, index) => `id-${index}`) }));
    expect(parsed.pinned).toEqual(["a"]);
    expect(parsed.muted).toHaveLength(1000);
  });
  it("survives denied browser storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });
    expect(loadInboxPresentation("key")).toEqual({ pinned: [], muted: [] });
  });
});
