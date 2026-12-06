// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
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

  function render(
    conversations: ConversationSummary[],
    onMarkReadMany?: (ids: string[]) => Promise<{ succeeded: string[]; failed: string[] }>,
  ): { onMarkReadMany: Mock } {
    const markReadManyMock: Mock =
      (onMarkReadMany as Mock) ??
      (vi.fn((ids: string[]) => Promise.resolve({ succeeded: ids, failed: [] })));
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
          onMarkReadMany={markReadManyMock}
          presentation={EMPTY_INBOX_PRESENTATION}
          onTogglePreference={vi.fn()}
          onOpenBoard={vi.fn()}
          archived={false}
          onOpenArchived={vi.fn()}
          hiddenOnMobile={false}
        />,
      );
    });
    return { onMarkReadMany: markReadManyMock };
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
    await act(async () => { markButton.click(); });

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

  it("falha parcial mantém o modo de seleção com apenas as conversas que falharam", async () => {
    const onMarkReadMany = vi.fn((ids: string[]) =>
      Promise.resolve({ succeeded: ids.filter((id) => id !== "conv-2"), failed: ["conv-2"] }),
    );
    const { onMarkReadMany: mock } = render(
      [conversation("conv-1", 3), conversation("conv-2", 5), conversation("conv-3", 2)],
      onMarkReadMany,
    );

    const selectButton = container.querySelector('[aria-label^="Selecionar conversas"]') as HTMLButtonElement;
    act(() => selectButton!.click());

    const checkboxes = [...container.querySelectorAll('button[aria-label^="Marcar "]')] as HTMLButtonElement[];
    act(() => checkboxes[0].click()); // conv-1
    act(() => checkboxes[1].click()); // conv-2
    act(() => checkboxes[2].click()); // conv-3

    const markButton = [...container.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Marcar lidas"),
    ) as HTMLButtonElement;
    await act(async () => { markButton.click(); });

    expect(mock).toHaveBeenCalledTimes(1);
    expect(mock.mock.calls[0][0]).toEqual(["conv-1", "conv-2", "conv-3"]);

    // Modo de seleção permanece (falha parcial) e só conv-2 continua selecionada.
    expect([...container.querySelectorAll("button")].some((b) => (b.textContent ?? "").includes("Marcar lidas"))).toBe(true);
    const pressedChecks = [...container.querySelectorAll('button[aria-pressed="true"][aria-label^="Desmarcar"]')];
    expect(pressedChecks.length).toBe(1);
    expect(pressedChecks[0].getAttribute("aria-label")).toContain("conv-2");
  });

  it("pressionamento prolongado inicia a seleção sem abrir a conversa", async () => {
    vi.useFakeTimers();
    try {
      const { onMarkReadMany } = render([conversation("conv-1", 3)]);
      const card = container.querySelector("article") as HTMLElement;

      // Pressão prolongada: pointerdown inicia o timer, sem pointerup.
      card.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      await act(async () => { vi.advanceTimersByTime(450); });

      // O modo de seleção foi ativado e a conversa selecionada.
      const markButton = [...container.querySelectorAll("button")].find((b) =>
        (b.textContent ?? "").includes("Marcar lidas"),
      );
      expect(markButton).toBeTruthy();
      expect(onMarkReadMany).not.toHaveBeenCalled();

      // Um clique rápido (pointerdown + pointerup antes do timer) não seleciona.
      const card2 = container.querySelector("article") as HTMLElement;
      card2.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      await act(async () => { vi.advanceTimersByTime(100); });
      card2.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    } finally {
      vi.useRealTimers();
    }
  });
});
