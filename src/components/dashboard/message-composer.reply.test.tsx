// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageComposer } from "./message-composer";

describe("MessageComposer (resposta / reply)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("não mostra a barra de quote quando não há mensagem citada", async () => {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer quickReplies={[]} onSendMessage={async () => undefined} />,
      );
    });
    expect(container.querySelector('[data-testid="reply-quote-bar"]')).toBeNull();
  });

  it("mostra a quote (autor + trecho) quando repliedTo está definida", async () => {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
          repliedTo={{ id: "m1", senderName: "Maria", snippet: "Olá, quer idade?" }}
        />,
      );
    });
    const bar = container.querySelector('[data-testid="reply-quote-bar"]');
    expect(bar).toBeTruthy();
    expect(bar?.textContent).toContain("Maria");
    expect(bar?.textContent).toContain("Olá, quer idade?");
    expect(container.querySelector('button[aria-label="Cancelar resposta"]')).toBeTruthy();
  });

  it("cancelar resposta dispara onCancelReply e remove a barra", async () => {
    const onCancelReply = vi.fn();
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
          repliedTo={{ id: "m1", senderName: "Maria", snippet: "texto citado" }}
          onCancelReply={onCancelReply}
        />,
      );
    });
    expect(container.querySelector('[data-testid="reply-quote-bar"]')).toBeTruthy();

    const cancel = container.querySelector(
      'button[aria-label="Cancelar resposta"]',
    ) as HTMLButtonElement;
    await act(async () => cancel.click());
    expect(onCancelReply).toHaveBeenCalledTimes(1);
  });

  it("ainda envia normalmente enquanto há uma quote ativas", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={onSendMessage}
          repliedTo={{ id: "m1", senderName: "Maria", snippet: "citação" }}
          onCancelReply={() => undefined}
        />,
      );
    });
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(textarea, "minha resposta");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const send = container.querySelector(
      'button[aria-label="Enviar mensagem"]',
    ) as HTMLButtonElement;
    await act(async () => send.click());
    expect(onSendMessage).toHaveBeenCalledWith("minha resposta");
  });
});
