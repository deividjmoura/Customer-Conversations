export interface HistoryPageState {
  hasMore: boolean;
  before: string | null;
  beforeId: string | null;
}

/** Latest-page fallback must not move the OLDEST loaded cursor forwards. */
export function mergeHistoryPageState(previous: HistoryPageState | undefined, incoming: HistoryPageState, exhaustedOlder = false): HistoryPageState {
  if (exhaustedOlder && previous) return { ...previous, hasMore: false };
  if (!previous?.before) return incoming;
  if (!incoming.before) return previous;
  const delta = Date.parse(incoming.before) - Date.parse(previous.before);
  if (delta < 0 || (delta === 0 && (incoming.beforeId ?? "") < (previous.beforeId ?? ""))) return incoming;
  // On the exact same page allow hasMore to become false, but never resurrect
  // exhausted older pagination merely because the latest page is full.
  if (delta === 0 && incoming.beforeId === previous.beforeId) return { ...previous, hasMore: previous.hasMore && incoming.hasMore };
  return previous;
}
