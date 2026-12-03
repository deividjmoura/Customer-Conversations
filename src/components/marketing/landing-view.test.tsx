import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { LandingView } from "./landing-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

/**
 * Mock do hero alinhado ao PR #89 (compositor sem botão dedicado de "/" e
 * placeholder curto) + metadata do cabeçalho clicável truncada no mobile.
 */
describe("LandingView — mock do produto", () => {
  const html = renderToString(<LandingView demoMode />);

  it("compositor do mock usa o placeholder curto do #89 e não anuncia botão de /", () => {
    expect(html).toContain("Sua mensagem...");
    expect(html).not.toContain("Escreva uma mensagem... use / para respostas rápidas");
    // O selo <Kbd>/</Kbd> do mock antigo não existe mais no compositor.
    expect(html).not.toMatch(/<kbd[^>]*>\/<\/kbd>/);
  });

  it("linha de metadata do contato é truncada (não estoura telas estreitas)", () => {
    const needle = "+55 47 99124-8830 · Business · +55 47 99616-2721";
    const index = html.indexOf(needle);
    expect(index).toBeGreaterThan(0);
    // Pega o <p ...> que envolve a metadata.
    const tagStart = html.lastIndexOf("<p", index);
    const tag = html.slice(tagStart, index);
    expect(tag).toContain("whitespace-nowrap");
    expect(tag).toContain("truncate");
  });
});
