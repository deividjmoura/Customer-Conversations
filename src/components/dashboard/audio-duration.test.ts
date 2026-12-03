import { describe, expect, it } from "vitest";
import { normalizeAudioDuration } from "./conversation-panel";

describe("normalizeAudioDuration", () => {
  it("descarta Infinity, NaN e valores negativos de notas de voz OGG/Opus", () => {
    expect(normalizeAudioDuration(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeAudioDuration(Number.NaN)).toBe(0);
    expect(normalizeAudioDuration(-5)).toBe(0);
  });

  it("preserva durações finitas positivas", () => {
    expect(normalizeAudioDuration(14.6)).toBe(14.6);
  });
});
