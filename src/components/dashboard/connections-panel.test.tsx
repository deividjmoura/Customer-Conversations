import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { getDemoDashboardData } from "@/lib/data/demo-data";
import { ConnectionsContent, ConnectionsPanel } from "./connections-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

const noop = () => undefined;

/** Página Conexões: ação de nova conexão vive dentro da própria página. */
describe("ConnectionsPanel", () => {
  const data = getDemoDashboardData();

  // O chrome do modal (título + botão “Nova conexão” no headerActions) renderiza
  // via portal no cliente; em Node (renderToString) o Modal retorna null. A
  // existência e o funcionamento do botão são garantidos pelo contrato tipado
  // (onNewConnection) e pela revisão manual em navegador; o conteúdo da página
  // é coberto pelos testes de ConnectionsContent abaixo.
  it("não renderiza nada quando fechada", () => {
    const html = renderToString(
      <ConnectionsPanel
        open={false}
        connections={data.connections}
        serviceAvailable
        onClose={noop}
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toBe("");
  });
});

describe("ConnectionsContent", () => {
  const data = getDemoDashboardData();

  it("lista as conexões cadastradas com ações por número", () => {
    const html = renderToString(
      <ConnectionsContent
        connections={data.connections}
        serviceAvailable={data.serviceAvailable}
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("+55 47 99616-2721");
    expect(html).toContain("Desconectar");
    expect(html).toContain("Reconectar");
    expect(html).toContain("Desconecte para redefinir");
    expect(html).toContain("Novo código");
  });

  it("orienta usar Nova conexão quando não há números cadastrados", () => {
    const html = renderToString(
      <ConnectionsContent
        connections={[]}
        serviceAvailable
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("Nenhuma conexão cadastrada");
    expect(html).toContain("Use “Nova conexão”");
    // Estado vazio acionável: CTA dentro da própria página.
    expect(html).toContain("Nova conexão</button>");
  });
});
