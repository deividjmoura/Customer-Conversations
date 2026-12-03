import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contrato estático de tokens e camadas de Escape no DashboardShell:
 * - cartão de pareamento bem-sucedido usa o token Lagom Fjord existente
 *   `bg-ok-tint` (antes: `bg-success-tint`, classe que o Tailwind não gera,
 *   deixando o cartão sem fundo);
 * - o listener global de Escape respeita `defaultPrevented`, para não fechar
 *   gaveta/painel quando um popover/Select/diálogo acima já consumiu a tecla.
 */

const dir = path.dirname(fileURLToPath(import.meta.url));
const shell = readFileSync(path.join(dir, "dashboard-shell.tsx"), "utf8");

describe("Tokens e camadas de Escape do shell", () => {
  it("cartão de pareamento usa bg-ok-tint (token existente), nunca bg-success-tint", () => {
    expect(shell).toContain("bg-ok-tint");
    expect(shell).not.toContain("bg-success-tint");
  });

  it("Escape global ignora eventos já consumidos por popover/diálogo acima", () => {
    expect(shell).toContain('event.key === "Escape" && !event.defaultPrevented');
  });
});
