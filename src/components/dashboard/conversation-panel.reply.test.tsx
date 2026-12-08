// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoDashboardData, getDemoMessages } from "@/lib/data/demo-data";
import { ConversationPanel } from "./conversation-panel";

const noop = () => undefined;
const conversation = getDemoDashboardData().conversations[0];
const sample = getDemoMessages(conversation.id)[0];

describe("ConversationPanel — responder mensagem (reply)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(overrides: Partial<Parameters<typeof ConversationPanel>[0]> = {}) {
    await act(async () =>
      root.render(
        <ConversationPanel
          conversation={conversation}
          messages={[{ ...sample, id: "msg-1", direction: "inbound" }]}
          tags={[]}
          quickReplies={[]}
          loading={false}
          loadingOlder={false}
          hasMore={false}
          error={null}
          mode="supabase"
          infoOpen={false}
          active
          onBack={noop}
          onLogout={noop}
          onClose={noop}
          onMinimize={noop}
          onToggleInfo={noop}
          onLoadOlder={noop}
          onRetry={noop}
          onSendMessage={async () => undefined}
          {...overrides}
        />,
      ),
    );
  }

  it("não renderiza o botão Responder quando onReplyMessage não é fornecido", async () => {
    await render();
    expect(
      container.querySelector('button[aria-label="Responder mensagem"]'),
    ).toBeNull();
  });

  it("renderiza o botão Responder acessível (rótulo) ao prover onReplyMessage", async () => {
    await render({ onReplyMessage: noop });
    const button = container.querySelector(
      'button[aria-label="Responder mensagem"]',
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    // Acessibilidade: o botão é focável via keyboard (não é hidden).
    expect(button.getAttribute("aria-label")).toBe("Responder mensagem");
  });

  it("chama onReplyMessage com a mensagem ao clicar em Responder", async () => {
    const onReplyMessage = vi.fn();
    await render({ onReplyMessage });
    const button = container.querySelector(
      'button[aria-label="Responder mensagem"]',
    ) as HTMLButtonElement;
    await act(async () => button.click());
    expect(onReplyMessage).toHaveBeenCalledTimes(1);
    const [message] = onReplyMessage.mock.calls[0];
    expect(message.id).toBe("msg-1");
  });

  it("responde ao deslizar a mensagem para a direita no mobile", async () => {
    const onReplyMessage = vi.fn();
    await render({ onReplyMessage });
    const bubble = container.querySelector('[data-direction="inbound"]') as HTMLElement;
    const start = new Event("touchstart", { bubbles: true });
    Object.defineProperty(start, "touches", {
      value: [{ clientX: 10, clientY: 20 }],
    });
    const end = new Event("touchend", { bubbles: true });
    Object.defineProperty(end, "changedTouches", {
      value: [{ clientX: 90, clientY: 24 }],
    });

    await act(async () => {
      bubble.dispatchEvent(start);
      bubble.dispatchEvent(end);
    });

    expect(onReplyMessage).toHaveBeenCalledTimes(1);
    expect(onReplyMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg-1" }));
  });

  it("mostra o trecho da mensagem original quando ela está no histórico carregado", async () => {
    await render({
      onReplyMessage: noop,
      messages: [
        { ...sample, id: "msg-src", direction: "inbound", content: "Trecho da mensagem original" },
        { ...sample, id: "msg-1", direction: "outbound", content: "Minha resposta", replied_to_message_id: "msg-src" },
      ],
    });
    expect(container.textContent).toContain("Maria Oliveira");
    expect(container.textContent).toContain("Trecho da mensagem original");
  });

  it("mantém um fallback quando a mensagem original não está carregada", async () => {
    await render({
      onReplyMessage: noop,
      messages: [
        { ...sample, id: "msg-1", direction: "outbound", replied_to_message_id: "msg-antiga" },
      ],
    });
    expect(container.textContent).toContain("Mensagem original não carregada");
  });

  it("mantém o botão Encaminhar já existente (não regride o forwarding)", async () => {
    const onForwardMessage = vi.fn();
    await render({ onForwardMessage, onReplyMessage: noop });
    expect(
      container.querySelector('button[aria-label="Encaminhar mensagem"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('button[aria-label="Responder mensagem"]'),
    ).toBeTruthy();
  });
});
