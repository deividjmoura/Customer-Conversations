import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contrato de layout do quadro de conversas (Kanban):
 *
 * Na produção real o quadro convive com a dock (68px) e, no estado sem
 * conversa selecionada, com o painel de informações (344px). Com mínimo de
 * 19rem (304px) por coluna, 4 colunas = 1216px não cabem em viewports
 * comuns (1280–1600px): a última coluna ficava cortada atrás do painel e a
 * scrollbar horizontal (overlay) cobria o rodapé do quadro. O contrato
 * abaixo trava a correção:
 *  - colunas encolhem até 15.5rem antes de acionar rolagem horizontal;
 *  - a faixa do quadro reserva espaço para a scrollbar (pb) — nada de
 *    conteúdo sob a barra;
 *  - as listas de cada coluna usam scrollbar-gutter estável.
 */

const dir = path.dirname(fileURLToPath(import.meta.url));
const board = readFileSync(path.join(dir, "conversation-board.tsx"), "utf8");

describe("Layout do quadro (Kanban) sem sobreposição", () => {
  it("colunas encolhem até 15.5rem no desktop antes de rolar horizontalmente", () => {
    expect(board).toContain("xl:min-w-[15.5rem] xl:flex-1");
    // O mínimo antigo (19rem) obrigava overflow em viewports comuns.
    expect(board).not.toContain("xl:min-w-[19rem]");
  });

  it("faixa do quadro reserva espaço para a scrollbar horizontal", () => {
    const strip = board.slice(board.indexOf("{/* Colunas (tablet e desktop) */}"), board.indexOf("{/* Coluna ativa"));
    expect(strip).toContain("overflow-x-auto");
    expect(strip).toContain("pb-2");
  });

  it("listas de colunas com scrollbar-gutter estável (sem cobrir cartões)", () => {
    const occurrences = board.split("[scrollbar-gutter:stable]").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});
