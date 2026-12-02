import { describe, it, expect } from "vitest";
import {
  formatMessageTime,
  formatListTime,
  formatDaySeparator,
  formatFullDateTime,
  formatShortDate,
  formatRelative,
} from "./format";

// Datas relativas a "agora" para comportamento determinístico de
// isToday / isYesterday, independente da data em que roda o teste.
function shiftDays(days: number, hour = 14, minute = 35): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d;
}

const iso = (d: Date) => d.toISOString();

const today = shiftDays(0);
const yesterday = shiftDays(-1, 9, 10);
const older = shiftDays(-20, 10, 0);

describe("formatMessageTime", () => {
  it("formata para HH:mm", () => {
    expect(formatMessageTime(iso(today))).toBe("14:35");
  });
  it("retorna vazio para entrada inválida", () => {
    expect(formatMessageTime("")).toBe("");
    expect(formatMessageTime("não é data")).toBe("");
  });
});

describe("formatListTime", () => {
  it("mostra Hora para hoje", () => {
    expect(formatListTime(iso(today))).toBe("Hoje 14:35");
  });
  it("mostra Ontem para ontem", () => {
    expect(formatListTime(iso(yesterday))).toBe("Ontem 09:10");
  });
  it("mostra data curta para dias anteriores", () => {
    expect(formatListTime(iso(older))).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
  });
  it("retorna vazio para null", () => {
    expect(formatListTime(null)).toBe("");
  });
});

describe("formatDaySeparator", () => {
  it("mostra Hoje/Ontem para datas recentes", () => {
    expect(formatDaySeparator(iso(today))).toBe("Hoje");
    expect(formatDaySeparator(iso(yesterday))).toBe("Ontem");
  });
  it("mostra o nome do dia para datas anteriores", () => {
    expect(formatDaySeparator(iso(older))).not.toBe("Hoje");
    expect(formatDaySeparator(iso(older))).not.toBe("Ontem");
  });
});

describe("formatFullDateTime", () => {
  it("formata data completa e retorna — para null", () => {
    expect(formatFullDateTime(iso(today))).toContain("14:35");
    expect(formatFullDateTime(null)).toBe("—");
  });
});

describe("formatShortDate", () => {
  it("formata para dd/MM/yyyy e — para null", () => {
    const d = shiftDays(-1, 0, 0);
    expect(formatShortDate(iso(d))).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(formatShortDate(null)).toBe("—");
  });
});

describe("formatRelative", () => {
  it("retorna um texto relativo para um instante no passado", () => {
    expect(formatRelative(iso(new Date(Date.now() - 60_000)))).toMatch(/há/);
  });
  it("retorna vazio para null", () => {
    expect(formatRelative(null)).toBe("");
  });
});
