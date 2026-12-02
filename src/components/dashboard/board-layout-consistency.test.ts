import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contrato de layout do quadro de conversas (Kanban) no sistema Lagom Fjord:
 * - quando a aba "Quadro" está ativa, as 4 colunas ocupam toda a área de conteúdo
 *   com largura mínima de 280px cada e expansão igualitária minmax(280px, 1fr);
 * - a faixa do quadro reserva espaço para a scrollbar horizontal (pb-2);
 * - as listas roláveis usam scrollbar-gutter estável para não cobrir cartões.
 */

const dir = path.dirname(fileURLToPath(import.meta.url));
const board = readFileSync(path.join(dir, "conversation-board.tsx"), "utf8");

describe("Layout do quadro (Kanban) sem sobreposição", () => {
  it("colunas mantêm mínimo de 280px com distribuição minmax(280px, 1fr) antes de rolar", () => {
    expect(board).toContain("min-w-[280px]");
    expect(board).toContain("auto-cols-[minmax(280px,1fr)]");
    expect(board).not.toContain("xl:min-w-[19rem]");
  });

  it("faixa do quadro reserva espaço para a scrollbar horizontal", () => {
    const strip = board.slice(
      board.indexOf("{/* Colunas (tablet e desktop)"),
      board.indexOf("{/* Coluna ativa"),
    );
    expect(strip).toContain("overflow-x-auto");
    expect(strip).toContain("pb-2");
  });

  it("listas de colunas com scrollbar-gutter estável (sem cobrir cartões)", () => {
    const occurrences = board.split("[scrollbar-gutter:stable]").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});
