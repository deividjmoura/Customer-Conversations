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

  it("exibe ações contextuais por estado (Desconectar quando conectado, Reconectar quando desconectado) e isola exclusão no menu", () => {
    const connected = data.connections[0]!;
    const disconnected = {
      ...connected,
      id: "conn-2",
      phone_number: "+5547988001122",
      connection_status: "disconnected" as const,
      service_connected: false,
    };

    const html = renderToString(
      <ConnectionsContent
        connections={[connected, disconnected]}
        serviceAvailable={data.serviceAvailable}
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("+55 47 99616-2721");
    expect(html).toContain("Desconectar");
    expect(html).toContain("Reconectar");
    expect(html).toContain("Novo código");
    expect(html).toContain("Redefinir sessão");
    expect(html).toContain("Desconecte para redefinir");
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("mantém os dados e as ações da conexão em blocos responsivos sem forçar uma linha horizontal", () => {
    const html = renderToString(
      <ConnectionsContent
        connections={[data.connections[0]!]}
        serviceAvailable={data.serviceAvailable}
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("flex min-w-0 flex-col gap-4");
    expect(html).toContain("flex min-w-0 flex-wrap items-center gap-2 pl-0");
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
    expect(html).toContain("Nova conexão</button>");
  });

  it("exibe Gerar código direto para número ainda não pareado sem exigir Reconectar", () => {
    const base = data.connections[0]!;
    const unpaired = {
      ...base,
      id: "conn-unpaired",
      phone_number: "+5547991112233",
      connection_status: "pending" as const,
      service_connected: false,
      service_registered: false,
    };

    const html = renderToString(
      <ConnectionsContent
        connections={[unpaired]}
        serviceAvailable
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("Gerar código");
    expect(html).not.toContain("Reconectar</button>");
  });
  it("mostra o nome personalizado junto do telefone e oferece renomear", () => {
    const base = data.connections[0]!;
    const named = { ...base, display_name: "Atendimento principal" };
    const html = renderToString(
      <ConnectionsContent
        connections={[named]}
        serviceAvailable={data.serviceAvailable}
        onPair={noop}
        onNewConnection={noop}
        onChanged={noop}
      />,
    );
    expect(html).toContain("Atendimento principal");
    expect(html).toContain("+55 47 99616-2721");
    expect(html).toContain("Renomear");
  });

});
