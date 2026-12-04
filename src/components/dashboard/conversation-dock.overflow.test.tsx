// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationSummary } from "@/lib/types";
import { ConversationDock } from "./conversation-dock";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/**
 * Regressão do menu "+N" do dock: antes ele vivia DENTRO do role="tablist"
 * (propriedade ARIA inválida e clipada pelo overflow-x-auto) e abria com
 * align="left" na borda direita da tela, transbordando o viewport.
 */
describe("ConversationDock — menu +N de abas excedentes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function conversations(count: number): ConversationSummary[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `conv-${index}`,
      organization_id: "org-1",
      status: "open" as const,
      created_at: "2026-12-02T09:00:00Z",
      customer_name: `Contato ${index}`,
      customer_phone: "5547996162721",
      customer_avatar: null,
      chat_type: "direct" as const,
      chat_name: null,
      seller_id: "seller-1",
      seller_name: "Ana",
      seller_avatar: null,
      whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
      connection_phone: "5547996160000",
      connection_type: "business" as const,
      connection_status: "connected" as const,
      message_count: 3,
      last_message_at: "2026-12-02T10:00:00Z",
      last_message_content: "Olá!",
      last_message_type: "text" as const,
      unread_count: index,
      tag_ids: [],
    }));
  }

  function renderDock(count: number) {
    act(() => {
      root.render(
        <ConversationDock
          openConversations={conversations(count)}
          activeId={null}
          secondarySplitId={null}
          splitMode={false}
          canSplit={false}
          onSelectBoard={() => undefined}
          onSelectConversation={() => undefined}
          onCloseConversation={() => undefined}
          onToggleSplit={() => undefined}
        />,
      );
    });
  }

  it("o gatilho +N fica fora do tablist e abre menu alinhado à direita", () => {
    renderDock(8);
    const tablist = document.querySelector('[role="tablist"]')!;
    const trigger = document.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.getAttribute("aria-label")).toContain("conversas abertas");
    // Propriedade ARIA: o menu button não pode ser descendente do tablist.
    expect(tablist.contains(trigger)).toBe(false);
    expect(tablist.querySelectorAll('[role="tab"]').length).toBeGreaterThanOrEqual(1);

    act(() => trigger.click());
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.className).toContain("fixed");
    expect(menu.style.left).not.toBe("");
    expect(menu.className).not.toContain("left-0");
    // Largura responsiva: nunca transborda o viewport estreito.
    expect(menu.className).toContain("calc(100vw-1.5rem)");

    // Itens do menu com rótulos completos + botão fechar como menuitem.
    const menuitems = menu.querySelectorAll('[role="menuitem"]');
    expect(menuitems.length).toBeGreaterThan(0);
    const closeButtons = menu.querySelectorAll('button[aria-label^="Fechar conversa com"]');
    // Cada linha tem 2 menuitems: selecionar + fechar.
    expect(menuitems.length).toBe(closeButtons.length * 2);
  });

  it("menuitem escolhido fecha o menu e seleciona a conversa", () => {
    const onSelect = vi.fn();
    act(() => {
      root.render(
        <ConversationDock
          openConversations={conversations(8)}
          activeId={null}
          secondarySplitId={null}
          splitMode={false}
          canSplit={false}
          onSelectBoard={() => undefined}
          onSelectConversation={onSelect}
          onCloseConversation={() => undefined}
          onToggleSplit={() => undefined}
        />,
      );
    });
    const trigger = document.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
    act(() => trigger.click());
    const item = document.querySelector('[role="menuitem"]:not([aria-label])') as HTMLButtonElement;
    act(() => item.click());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(typeof onSelect.mock.calls[0][0]).toBe("string");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});
