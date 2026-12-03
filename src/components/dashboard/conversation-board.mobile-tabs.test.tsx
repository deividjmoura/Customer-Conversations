// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laneDefinition, type LaneGroup, type LaneId } from "@/lib/design";
import type { ConversationSummary } from "@/lib/types";
import { ConversationBoard } from "./conversation-board";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/**
 * Regressão de acessibilidade das abas segmentadas do quadro (< 768px):
 * roving tabIndex + ArrowLeft/ArrowRight/Home/End e painéis com role/tabpanel.
 */
describe("ConversationBoard — abas mobile (< 768px)", () => {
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

  const conversation = {
    id: "conv-1",
    customer_name: "Marina Costa",
    customer_phone: "5547996162721",
    customer_avatar: null,
    status: "open",
    unread_count: 0,
    tag_ids: [],
    chat_type: "direct",
    connection_phone: "5547996160000",
    connection_type: "business",
    connection_status: "connected",
    last_message_at: "2026-12-02T10:00:00Z",
    last_message_type: "text",
  } as unknown as ConversationSummary;

  function groups(): LaneGroup[] {
    return (["unread", "open", "pending", "resolved"] as LaneId[]).map((id) => ({
      lane: laneDefinition(id),
      conversations: id === "open" ? [conversation] : [],
    }));
  }

  function render(mobileLane: LaneId = "unread") {
    act(() => {
      root.render(
        <ConversationBoard
          groups={groups()}
          tags={[]}
          selectedId={null}
          onSelect={() => undefined}
          onOpenContactInfo={() => undefined}
          mobileLane={mobileLane}
          onMobileLaneChange={() => undefined}
        />,
      );
    });
    return document.querySelector('[role="tablist"]')!;
  }

  function tabOf(laneId: LaneId) {
    return document.getElementById(`board-tab-${laneId}`) as HTMLButtonElement;
  }

  function key(element: Element, keyName: string) {
    act(() => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }),
      );
    });
  }

  it("apenas a aba ativa tem tabIndex 0 (roving) e referencia o tabpanel", () => {
    render("open");
    const tablist = document.querySelector('[role="tablist"]')!;
    expect(tablist.getAttribute("aria-label")).toBe("Colunas do quadro");
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs).toHaveLength(4);
    expect(tabs.filter((tab) => tab.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(tabOf("open").getAttribute("tabindex")).toBe("0");
    expect(tabOf("open").getAttribute("aria-selected")).toBe("true");
    expect(tabOf("unread").getAttribute("tabindex")).toBe("-1");
    expect(tabOf("open").getAttribute("aria-controls")).toBe("board-panel-open");

    const panel = document.getElementById("board-panel-open")!;
    expect(panel.getAttribute("role")).toBe("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe("board-tab-open");
  });

  it("ArrowRight/ArrowLeft movem o foco entre as colunas em ciclo", () => {
    render("open");
    const tablist = document.querySelector('[role="tablist"]')!;

    key(tablist, "ArrowRight");
    expect(document.activeElement).toBe(tabOf("pending"));

    key(tablist, "ArrowRight");
    expect(document.activeElement).toBe(tabOf("resolved"));

    key(tablist, "ArrowRight");
    // Ciclo fecha no início.
    expect(document.activeElement).toBe(tabOf("unread"));

    key(tablist, "ArrowLeft");
    expect(document.activeElement).toBe(tabOf("resolved"));
  });

  it("Home e End vão para a primeira e última coluna", () => {
    render("pending");
    const tablist = document.querySelector('[role="tablist"]')!;

    key(tablist, "Home");
    expect(document.activeElement).toBe(tabOf("unread"));

    key(tablist, "End");
    expect(document.activeElement).toBe(tabOf("resolved"));
  });

  it("focar uma aba por Tab também a torna o stop ativo", () => {
    render("unread");
    act(() => {
      tabOf("pending").focus();
    });
    expect(tabOf("pending").getAttribute("tabindex")).toBe("0");
    expect(tabOf("unread").getAttribute("tabindex")).toBe("-1");
  });
});
