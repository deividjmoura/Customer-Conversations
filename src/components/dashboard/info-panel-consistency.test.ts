import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contrato de estabilidade de layout do painel de informações do cliente
 * (campos de gestão): o mesmo componente é montado no estado vazio (coluna
 * fixa) e com um chat aberto (gaveta). Larguras diferentes entre os dois
 * contêineres causam reflow visível ao abrir/minimizar um chat, e a ausência
 * de scrollbar-gutter estável desloca os campos horizontalmente quando a
 * barra de rolagem aparece/desaparece. Este teste trava os dois requisitos.
 */

const dir = path.dirname(fileURLToPath(import.meta.url));
const shell = readFileSync(path.join(dir, "dashboard-shell.tsx"), "utf8");
const infoPanel = readFileSync(path.join(dir, "customer-info-panel.tsx"), "utf8");

describe("Estabilidade de layout do painel de informações", () => {
  it("usa a MESMA largura no estado vazio e na gaveta do chat (sem reflow de 8px)", () => {
    // Largura canônica: 21.5rem (336→344px unificados).
    const occurrences = shell.split("w-[21.5rem]").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
    // A largura antiga (21rem) não pode permanecer em nenhum contêiner.
    expect(shell).not.toContain("w-[21rem]");
  });

  it("reserva a gutter da scrollbar no corpo rolável (sem deslocamento horizontal)", () => {
    expect(infoPanel).toContain("[scrollbar-gutter:stable]");
  });

  it("não anima largura/posição na gaveta (apenas transform/opacity)", () => {
    // A gaveta usa animate-slide-left (transform-only) — nenhuma transição
    // de width/height pode existir no contêiner da gaveta (recorte limitado
    // ao bloco da gaveta: do marcador até o próximo painel do shell).
    const start = shell.indexOf("customer-info-drawer");
    const end = shell.indexOf("<ConnectionsPanel", start);
    const drawer = shell.slice(start, end === -1 ? undefined : end);
    expect(drawer).toContain("animate-slide-left");
    expect(drawer).not.toContain("transition-[width");
    expect(drawer).not.toContain("transition-all");
  });
});
