// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarConversations } from "./SidebarConversations";
import { EMPTY_INBOX_PRESENTATION } from "@/lib/inbox-presentation";
import type { ConversationSummary } from "@/lib/types";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/** Grupos e listas de transmissão no inbox (issue #78): classificação, rótulo e filtro. */

function conversation(overrides: Partial<ConversationSummary> & { id: string }): ConversationSummary {
  return {
    whatsapp_connection_id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org-1",
    status: "open",
    unread_count: 0,
    last_message_at: "2026-12-06T10:00:00.000Z",
    created_at: "2026-12-06T09:00:00.000Z",
    customer_name: "",
    customer_phone: "",
    customer_avatar: null,
    chat_type: "direct",
    chat_jid: `${overrides.id}@s.whatsapp.net`,
    chat_name: null,
    seller_id: "seller-1",
    seller_name: "Atendimento",
    seller_avatar: null,
    connection_phone: "5511888888888",
    connection_type: "business",
    connection_status: "connected",
    last_message_content: "Olá",
    last_message_type: "text",
    last_message_direction: "inbound",
    tag_ids: [],
    ...overrides,
  };
}

describe("SidebarConversations — grupos e transmissões", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function render(conversations: ConversationSummary[]) {
    act(() => {
      root.render(
        <SidebarConversations
          conversations={conversations}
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
    });
  }

  it("exibe rótulo de grupo e transmissão sem inventar telefone E.164", () => {
    render([
      conversation({ id: "grp", chat_type: "group", chat_jid: "120363012345678901@g.us", chat_name: "Equipe Vendas" }),
      conversation({ id: "bc", chat_type: "broadcast", chat_jid: "5511999999999@broadcast", chat_name: "Promoções" }),
    ]);
    const text = container.textContent ?? "";
    expect(text).toContain("Equipe Vendas");
    expect(text).toContain("Grupo");
    expect(text).toContain("Promoções");
    expect(text).toContain("Transmissão");
    // Nenhum telefone E.164 inventado para grupo/transmissão.
    expect(text).not.toContain("5511999999999@s.whatsapp.net");
    expect(text).not.toContain("120363012345678901");
  });

  it("a aba Grupos filtra somente conversas de grupo", () => {
    render([
      conversation({ id: "grp", chat_type: "group", chat_jid: "120363012345678901@g.us", chat_name: "Equipe" }),
      conversation({ id: "dir", chat_type: "direct", chat_jid: "5511999999999@s.whatsapp.net", customer_phone: "5511999999999", customer_name: "Marina" }),
      conversation({ id: "bc", chat_type: "broadcast", chat_jid: "5511888888888@broadcast", chat_name: "Promos" }),
    ]);

    // Aba inicial (Tudo) mostra todas as três.
    expect((container.textContent ?? "").includes("Marina")).toBe(true);

    // Ativa a aba Grupos.
    const groupsTab = container.querySelector('[id="inbox-tab-groups"]') as HTMLButtonElement;
    act(() => groupsTab.click());

    const text = container.textContent ?? "";
    expect(text).toContain("Equipe");
    expect(text).not.toContain("Marina");
    expect(text).not.toContain("Promos");
  });
});
