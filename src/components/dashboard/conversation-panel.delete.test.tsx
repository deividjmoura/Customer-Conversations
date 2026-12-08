// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoDashboardData, getDemoMessages } from "@/lib/data/demo-data";
import { ConversationPanel } from "./conversation-panel";

const noop = () => undefined;
const conversation = getDemoDashboardData().conversations[0];
const sample = getDemoMessages(conversation.id)[0];

describe("ConversationPanel — excluir mensagem local (#145)", () => {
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

  it("não renderiza o botão Excluir quando onDeleteMessage não é fornecido", async () => {
    await render();
    expect(
      container.querySelector('button[aria-label="Excluir mensagem"]'),
    ).toBeNull();
  });

  it("renderiza o botão Excluir acessível ao prover onDeleteMessage", async () => {
    await render({ onDeleteMessage: noop });
    const button = container.querySelector(
      'button[aria-label="Excluir mensagem"]',
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.getAttribute("aria-label")).toBe("Excluir mensagem");
  });

  it("chama onDeleteMessage com a mensagem ao clicar em Excluir", async () => {
    const onDeleteMessage = vi.fn();
    await render({ onDeleteMessage });
    const button = container.querySelector(
      'button[aria-label="Excluir mensagem"]',
    ) as HTMLButtonElement;
    await act(async () => button.click());
    expect(onDeleteMessage).toHaveBeenCalledTimes(1);
    expect(onDeleteMessage.mock.calls[0][0].id).toBe("msg-1");
  });

  it("mantém Responder e Encaminhar junto do Excluir (não regride as ações)", async () => {
    await render({
      onDeleteMessage: noop,
      onReplyMessage: noop,
      onForwardMessage: noop,
    });
    expect(container.querySelector('button[aria-label="Responder mensagem"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Encaminhar mensagem"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Excluir mensagem"]')).toBeTruthy();
  });
});
