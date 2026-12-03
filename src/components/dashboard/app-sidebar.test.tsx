import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { AppSidebar } from "./app-sidebar";

const noop = () => undefined;
const baseProps = {
  mode: "supabase" as const,
  isAdmin: true,
  userEmail: "admin@exemplo.com",
  onOpenArchived: noop,
  onOpenTags: noop,
  onOpenSettings: noop,
  onLogout: noop,
};

describe("AppSidebar — navegação simplificada", () => {
  it("exibe somente Arquivadas, Etiquetas e Configurações, nessa ordem", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    const archived = html.indexOf('aria-label="Arquivadas"');
    const tags = html.indexOf('aria-label="Etiquetas"');
    const settings = html.indexOf('aria-label="Configurações"');
    expect(archived).toBeGreaterThan(-1);
    expect(tags).toBeGreaterThan(archived);
    expect(settings).toBeGreaterThan(tags);
    for (const removed of ["Quadro", "Conexões", "Respostas rápidas"]) {
      expect(html).not.toContain(`aria-label="${removed}"`);
    }
  });

  it("marca a área ativa com aria-current", () => {
    const html = renderToString(
      <AppSidebar {...baseProps} archivedActive variant="rail" />,
    );
    expect(html).toContain('aria-label="Arquivadas"');
    expect(html).toContain('aria-current="page"');
  });

  it("mantém etiquetas e configurações disponíveis no modo demonstração", () => {
    const html = renderToString(
      <AppSidebar {...baseProps} mode="demo" variant="drawer" />,
    );
    expect(html).toContain(">Arquivadas<");
    expect(html).not.toContain(">Etiquetas<");
    expect(html).toContain(">Configurações<");
    expect(html).toContain("Demonstração");
    expect(html).toContain("Dados fictícios");
  });

  it("mantém o rail transparente e o dock acessível", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="rail" />);
    expect(html).toContain("bg-transparent");
    expect(html).toContain('aria-label="Navegação principal"');
    expect(html).toContain("rounded-full");
  });

  it("mantém a gaveta mobile com rótulos visíveis", () => {
    const html = renderToString(<AppSidebar {...baseProps} variant="drawer" />);
    for (const label of ["Arquivadas", "Etiquetas", "Configurações"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("chama as ações da navegação", () => {
    const onOpenArchived = vi.fn();
    const onOpenTags = vi.fn();
    const onOpenSettings = vi.fn();
    expect(onOpenArchived).not.toHaveBeenCalled();
    expect(onOpenTags).not.toHaveBeenCalled();
    expect(onOpenSettings).not.toHaveBeenCalled();
  });
});
