import { describe, expect, it } from "vitest";
import { mergeHistoryPageState } from "./history-page-state";

describe("history cursor reconciliation", () => {
  const older = { hasMore: true, before: "2026-12-01T00:00:00Z", beforeId: "a" };
  const latest = { hasMore: false, before: "2026-12-03T00:00:00Z", beforeId: "z" };
  it("não reinicia cursor antigo a cada fallback de 20s", () => {
    expect(mergeHistoryPageState(older, latest)).toEqual(older);
  });
  it("aceita paginação mais antiga e preserva o esgotamento", () => {
    const exhausted = { ...older, hasMore: false };
    expect(mergeHistoryPageState(latest, exhausted)).toEqual(exhausted);
    expect(mergeHistoryPageState(exhausted, { ...latest, hasMore: true })).toEqual(exhausted);
    expect(mergeHistoryPageState(older, { hasMore: false, before: null, beforeId: null }, true)).toEqual(exhausted);
  });
  it("desempata timestamps pelo ID e ignora resposta vazia concorrente", () => {
    expect(mergeHistoryPageState({ ...older, beforeId: "z" }, older)).toEqual(older);
    expect(mergeHistoryPageState(older, { before: null, beforeId: null, hasMore: false })).toEqual(older);
  });
});
