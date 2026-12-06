// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarConversations } from "./SidebarConversations";
import { EMPTY_INBOX_PRESENTATION } from "@/lib/inbox-presentation";
import type { ConversationSummary } from "@/lib/types";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/** Seleção múltipla + marcar como lidas em lote (issue #128). */

function conversation(id: string, unread: number): ConversationSummary {
  return {
    id,
    whatsapp_connection_id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org-1",
    status: "open",
    unread_count: unread,
    last_message_at: "2026-12-06T10:00:00.000Z",
    created_at: "2026-12-06T09:00:00.000Z",
    customer_name: `Conversa ${id}`,
    customer_phone: "5511999999999",
    customer_avatar: null,
    chat_type: "direct",
    chat_jid: "5511999999999@s.whatsapp.net",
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
  };
}

describe("SidebarConversations — seleção múltipla e marcar lidas em lote", () => {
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
    const onMarkReadMany = vi.fn();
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
          onMarkReadMany={onMarkReadMany}
          presentation={EMPTY_INBOX_PRESENTATION}
          onTogglePreference={vi.fn()}
          onOpenBoard={vi.fn()}
          archived={false}
          onOpenArchived={vi.fn()}
          hiddenOnMobile={false}
        />,
      );
    });
    return { onMarkReadMany };
  }

  it("entra no modo de seleção e marca somente as conversas selecionadas", async () => {
    const { onMarkReadMany } = render([conversation("conv-1", 3), conversation("conv-2", 5), conversation("conv-3", 0)]);

    // Ativa o modo de seleção pelo atalho acessível do cabeçalho.
    const selectButton = container.querySelector('[aria-label^="Selecionar conversas"]') as HTMLButtonElement;
    expect(selectButton).not.toBeNull();
    act(() => selectButton!.click());

    // Marca duas conversas (conv-1 e conv-2) pelos checkboxes.
    const checkboxes = [...container.querySelectorAll('button[aria-label^="Marcar "]')] as HTMLButtonElement[];
    expect(checkboxes.length).toBe(3);
    act(() => checkboxes[0].click());
    act(() => checkboxes[1].click());

    // Contador exibe a quantidade selecionada.
    expect(container.textContent).toContain("2");

    // Aplica a marcação em lote.
    const markButton = [...container.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Marcar lidas"),
    ) as HTMLButtonElement;
    act(() => markButton.click());

    expect(onMarkReadMany).toHaveBeenCalledTimes(1);
    expect(onMarkReadMany.mock.calls[0][0]).toEqual(["conv-1", "conv-2"]);

    // Seleção é limpa após a ação.
    const remaining = container.querySelectorAll('button[aria-pressed="true"]');
    expect(remaining.length).toBe(0);
  });

  it("não envia a ação em lote sem seleção e permite cancelar", async () => {
    const { onMarkReadMany } = render([conversation("conv-1", 2)]);
    const selectButton = container.querySelector('[aria-label^="Selecionar conversas"]') as HTMLButtonElement;
    act(() => selectButton!.click());

    const cancel = container.querySelector('[aria-label="Cancelar seleção"]') as HTMLButtonElement;
    act(() => cancel.click());

    // Volta ao modo normal (sem botão de marcar lidas em lote).
    expect([...container.querySelectorAll("button")].some((b) => (b.textContent ?? "").includes("Marcar lidas"))).toBe(false);
    expect(onMarkReadMany).not.toHaveBeenCalled();
  });

  it("fora do modo de seleção, o clique normal abre a conversa (não seleciona)", async () => {
    const onSelect = vi.fn();
    const onMarkReadMany = vi.fn();
    act(() => {
      root.render(
        <SidebarConversations
          conversations={[conversation("conv-1", 2)]}
          tags={[]}
          selectedId={null}
          search=""
          onSearchChange={vi.fn()}
          onSelect={onSelect}
          onOpenInfo={vi.fn()}
          onArchive={vi.fn()}
          onMarkUnread={vi.fn()}
          onMarkReadMany={onMarkReadMany}
          presentation={EMPTY_INBOX_PRESENTATION}
          onTogglePreference={vi.fn()}
          onOpenBoard={vi.fn()}
          archived={false}
          onOpenArchived={vi.fn()}
          hiddenOnMobile={false}
        />,
      );
    });

    const cardButton = [...container.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Conversa conv-1"),
    ) as HTMLButtonElement;
    act(() => cardButton.click());
    expect(onSelect).toHaveBeenCalledWith("conv-1");
    expect(onMarkReadMany).not.toHaveBeenCalled();
  });
});
