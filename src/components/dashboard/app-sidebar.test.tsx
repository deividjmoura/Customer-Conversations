import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { AppSidebar } from "./app-sidebar";

const noop = () => undefined;

const baseProps = {
  mode: "supabase" as const,
  isAdmin: true,
  userEmail: "admin@exemplo.com",
  onOpenConnections: noop,
  onOpenTags: noop,
  onOpenQuickReplies: noop,
  onLogout: noop,
  connectionAlerts: 0,
};

/**
 * Navegação lateral (dock de ícones no desktop, gaveta com rótulos no mobile).
 * A magnificação por hover é comportamento de ponteiro no navegador — coberto
 * por revisão manual; aqui validamos estrutura, rótulos acessíveis e estados.
 */
describe("AppSidebar — dock de ícones (rail)", () => {
  it("renderiza itens apenas como ícones com aria-label e tooltip nomeados", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);

    for (const label of ["Quadro", "Conexões", "Etiquetas", "Respostas rápidas"]) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    // Cada rótulo também existe como tooltip acessível (hover/foco).
    for (const label of ["Quadro", "Conexões", "Etiquetas", "Respostas rápidas"]) {
      expect(html).toContain(`>${label}</span>`);
    }
    // Não há texto de navegação visível fora das tooltips/aria.
    expect(html).not.toContain("Recolher");
    expect(html).not.toContain("Expandir menu");
  });

  it("marca o item ativo com aria-current", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Quadro"');
  });

  it("restringe Conexões a administradores, mantendo as demais áreas", () => {
    const html = renderToString(
      <AppSidebar {...baseProps} isAdmin={false} variant="rail" />,
    );
    expect(html).not.toContain('aria-label="Conexões"');
    expect(html).toContain('aria-label="Etiquetas"');
    expect(html).toContain('aria-label="Respostas rápidas"');
  });

  it("sinaliza alertas de conexão com um ponto no ícone", () => {
    const html = renderToString(
      <AppSidebar {...baseProps} connectionAlerts={2} variant="rail" />,
    );
    expect(html).toContain('aria-label="2 alertas"');
  });

  it("aplica transform neutro em render inicial (magnificação só no cliente)", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    expect(html).toContain("transform:scale(1)");
  });

  it("dock flutuante: rail sem contêiner, painel ou coluna colorida", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    // O contêiner do rail é transparente — nenhum fundo de painel atrás dos
    // ícones (as bolhas de tooltip usam bg-sidebar, mas são transientes).
    const asideTag = html.slice(html.indexOf("<aside"), html.indexOf(">", html.indexOf("<aside")));
    expect(asideTag).toContain("bg-transparent");
    expect(asideTag).not.toContain("bg-sidebar");
    expect(asideTag).not.toContain("bg-surface");
    expect(asideTag).not.toContain("border-l");
    expect(asideTag).not.toContain("border-r");
  });

  it("dock flutuante: item ativo por indicador discreto, sem quadrado preenchido", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("data-dock-indicator");
  });
});

describe("AppSidebar — gaveta mobile (drawer)", () => {
  it("mantém os rótulos visíveis junto aos ícones", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="drawer" />);
    for (const label of ["Quadro", "Conexões", "Etiquetas", "Respostas rápidas"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("mostra a sessão e o modo demonstração", () => {
    const html = renderToString(
      <AppSidebar {...baseProps} mode="demo" variant="drawer" />,
    );
    expect(html).toContain("Demonstração");
    expect(html).toContain("Dados fictícios");
  });

  it("preserva a gaveta como painel escuro (overlay de diálogo, não rail)", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="drawer" />);
    expect(html).toContain("bg-sidebar");
  });
});
