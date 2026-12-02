import { describe, expect, it } from "vitest";
import { AVATAR_TONE_COUNT, avatarTone } from "./avatar";
import { connectionTone, conversationTone, shortConnectionLabel } from "./status";

describe("avatarTone", () => {
  it("é determinístico para o mesmo nome", () => {
    expect(avatarTone("Maria Oliveira")).toEqual(avatarTone("Maria Oliveira"));
    expect(avatarTone("Ana")).not.toEqual(avatarTone(""));
  });

  it("distribui entre a paleta com cores válidas", () => {
    const tones = new Set(
      Array.from({ length: 60 }, (_, index) => avatarTone(`contato-${index}`).background),
    );
    expect(tones.size).toBeGreaterThan(1);
    expect(tones.size).toBeLessThanOrEqual(AVATAR_TONE_COUNT);
    for (const tone of tones) expect(tone).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("não quebra com nome ausente", () => {
    expect(avatarTone(null).background).toMatch(/^#/);
  });
});

describe("status", () => {
  it("mapeia estados de conexão para tons semânticos", () => {
    expect(connectionTone("connected")).toBe("success");
    expect(connectionTone("error")).toBe("danger");
    expect(connectionTone("pending")).toBe("warning");
    expect(connectionTone("disconnected")).toBe("neutral");
  });

  it("mapeia estados de conversa", () => {
    expect(conversationTone("open")).toBe("accent");
    expect(conversationTone("pending")).toBe("warning");
    expect(conversationTone("resolved")).toBe("success");
    expect(conversationTone("closed")).toBe("neutral");
  });

  it("mantém rótulos curtos e legíveis", () => {
    expect(shortConnectionLabel("connected")).toBe("Conectado");
    expect(shortConnectionLabel("pending")).toBe("Pareando");
  });
});
