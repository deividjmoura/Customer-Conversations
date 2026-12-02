import { describe, it, expect } from "vitest";
import { cn, getInitials, avatarColor, formatBytes, formatPhone } from "./utils";

describe("cn", () => {
  it("combina classes e remove conflitos", () => {
    expect(cn("px-2", "py-1", "px-4")).toBe("py-1 px-4");
  });
  it("ignora valores vazios/falsos", () => {
    expect(cn("px-2", undefined, null, false, "")).toBe("px-2");
  });
});

describe("getInitials", () => {
  it("pega iniciais de nome e sobrenome", () => {
    expect(getInitials("João Silva")).toBe("JS");
  });
  it("pega duas letras quando há só um nome", () => {
    expect(getInitials("João")).toBe("JO");
  });
  it("retorna '?' para vazio/null", () => {
    expect(getInitials(null)).toBe("?");
    expect(getInitials("")).toBe("?");
    expect(getInitials("   ")).toBe("?");
  });
});

describe("avatarColor", () => {
  it("é determinístico para um seed", () => {
    expect(avatarColor("ana")).toBe(avatarColor("ana"));
  });
  it("retorna uma classe válida", () => {
    expect(avatarColor("ana")).toMatch(/^bg-.+ text-.+$/);
  });
  it("varia entre seeds diferentes", () => {
    const colors = new Set(
      Array.from({ length: 40 }, (_, i) => avatarColor(`id-${i}`)),
    );
    expect(colors.size).toBeGreaterThan(1);
  });
});

describe("formatBytes", () => {
  it("retorna vazio para nulo/zero", () => {
    expect(formatBytes(null)).toBe("");
    expect(formatBytes(0)).toBe("");
  });
  it("formata bytes, KB, MB e GB", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(1500)).toBe("1.5 KB");
    expect(formatBytes(1_500_000)).toBe("1.4 MB");
    expect(formatBytes(2_000_000_000)).toBe("1.9 GB");
  });
});

describe("formatPhone", () => {
  it("retorna o número de entrada sem alterações", () => {
    expect(formatPhone("+55 21 90000-1001")).toBe("+55 21 90000-1001");
  });
});
