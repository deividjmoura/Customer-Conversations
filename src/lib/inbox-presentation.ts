export interface InboxPresentation { pinned: string[]; muted: string[] }
export const EMPTY_INBOX_PRESENTATION: InboxPresentation = { pinned: [], muted: [] };

/** Browser-only preferences, partitioned by authenticated user and connection UUID. */
export function inboxPresentationKey(userKey: string | undefined, connectionId: string | null): string {
  return `cc-wa-presentation:${userKey ?? "demo"}:${connectionId ?? "none"}`;
}
export function parseInboxPresentation(raw: string | null): InboxPresentation {
  try {
    const value = JSON.parse(raw ?? "null");
    const ids = (key: string): string[] => Array.isArray(value?.[key])
      ? [...new Set<string>(value[key].filter((id: unknown) => typeof id === "string" && id.length <= 100))].slice(0, 1000) : [];
    return { pinned: ids("pinned"), muted: ids("muted") };
  } catch { return { pinned: [], muted: [] }; }
}
export function loadInboxPresentation(key: string): InboxPresentation {
  try { return parseInboxPresentation(window.localStorage.getItem(key)); }
  catch { return { pinned: [], muted: [] }; }
}
