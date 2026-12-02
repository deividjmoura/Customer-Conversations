import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contrato de estabilidade de layout do painel de informações do contato:
 * - largura canônica unificada de 360px tanto na coluna que empurra o conteúdo
 *   no desktop (>= 1200px) quanto na gaveta (768-1199px e modo dividido);
 * - scrollbar-gutter estável no corpo rolável;
 * - gaveta animada apenas por transform/opacity (animate-slide-left / animate-sheet-up).
 */

const dir = path.dirname(fileURLToPath(import.meta.url));
const shell = readFileSync(path.join(dir, "dashboard-shell.tsx"), "utf8");
const infoPanel = readFileSync(path.join(dir, "customer-info-panel.tsx"), "utf8");

describe("Estabilidade de layout do painel de informações", () => {
  it("usa a mesma largura canônica de 360px na coluna desktop e na gaveta", () => {
    const occurrences = shell.split("360px").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(3);
    expect(shell).not.toContain("w-[21rem]");
  });

  it("reserva a gutter da scrollbar no corpo rolável (sem deslocamento horizontal)", () => {
    expect(infoPanel).toContain("[scrollbar-gutter:stable]");
  });

  it("não anima largura/posição na gaveta sobreposta (apenas transform/opacity)", () => {
    const start = shell.indexOf("customer-info-drawer");
    const end = shell.indexOf("<ConnectionsPanel", start);
    const drawer = shell.slice(start, end === -1 ? undefined : end);
    expect(drawer).toContain("animate-slide-left");
    expect(drawer).not.toContain("transition-[width");
    expect(drawer).not.toContain("transition-all");
  });
});
