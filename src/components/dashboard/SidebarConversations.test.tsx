import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { SidebarConversations } from "./SidebarConversations";
import { EMPTY_INBOX_PRESENTATION } from "@/lib/inbox-presentation";

function renderSidebar(archived = false) {
  return renderToString(
    <SidebarConversations
      conversations={[]}
      tags={[]}
      selectedId={null}
      search=""
      onSearchChange={vi.fn()}
      onSelect={vi.fn()}
      onOpenInfo={vi.fn()}
      onArchive={vi.fn()}
      onMarkUnread={vi.fn()}
      onMarkReadMany={vi.fn()}
      presentation={EMPTY_INBOX_PRESENTATION}
      onTogglePreference={vi.fn()}
      onOpenBoard={vi.fn()}
      archived={archived}
      onOpenArchived={vi.fn()}
      hiddenOnMobile={false}
    />,
  );
}

describe("SidebarConversations — acesso a Arquivadas", () => {
  it("exibe o atalho acessível no cabeçalho em layouts sem dock lateral", () => {
    const html = renderSidebar();
    expect(html).toContain('aria-label="Arquivadas"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("lg:hidden");
  });

  it("alterna o rótulo e o estado quando a caixa arquivada está aberta", () => {
    const html = renderSidebar(true);
    expect(html).toContain('aria-label="Voltar à caixa de entrada"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("limita a renderização inicial de listas extensas e exibe ação acessível para carregar o restante", () => {
    const manyConversations = Array.from({ length: 150 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      organization_id: "org-1",
      whatsapp_connection_id: "conn-1",
      status: "open" as const,
      unread_count: 0,
      last_message_at: new Date(Date.UTC(2026, 11, 4, 12, 0, 0) - index * 1000).toISOString(),
      created_at: "2026-12-04T12:00:00.000Z",
      customer_name: `Contato #${index + 1}`,
      customer_phone: `+554799100${String(index).padStart(4, "0")}`,
      customer_avatar: null,
      seller_id: "s-1",
      seller_name: "Atendente",
      seller_avatar: null,
      connection_phone: "+5547999000001",
      connection_type: "business" as const,
      connection_status: "connected" as const,
      last_message_content: "Olá",
      last_message_type: "text" as const,
    }));

    const html = renderToString(
      <SidebarConversations
        conversations={manyConversations}
        tags={[]}
        selectedId={null}
        search=""
        onSearchChange={vi.fn()}
        onSelect={vi.fn()}
        onOpenInfo={vi.fn()}
        onArchive={vi.fn()}
        onMarkUnread={vi.fn()}
        onMarkReadMany={vi.fn()}
        presentation={EMPTY_INBOX_PRESENTATION}
        onTogglePreference={vi.fn()}
        onOpenBoard={vi.fn()}
        archived={false}
        onOpenArchived={vi.fn()}
        hiddenOnMobile={false}
      />,
    );

    expect(html).toContain("Contato #1");
    expect(html).toContain("Contato #60");
    expect(html).not.toContain("Contato #61");
    expect(html).toContain("Mostrar mais conversas (90 restantes)");
  });
});
