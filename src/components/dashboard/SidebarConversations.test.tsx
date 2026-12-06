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
});
