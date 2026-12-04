// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationComposerFocus } from "./conversation-composer-focus";
import { MessageComposer } from "./message-composer";

describe("ConversationComposerFocus", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  function render(id = "chat-a", active = true, suspended = false) {
    act(() => root.render(
      <ConversationComposerFocus conversationId={id} active={active} suspended={suspended}>
        <MessageComposer quickReplies={[]} onSendMessage={async () => undefined} />
      </ConversationComposerFocus>,
    ));
  }

  it("posiciona o cursor no compositor ao abrir e trocar de conversa, sem rolar a página", () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    render();
    const textarea = container.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    (container.querySelector("button") as HTMLButtonElement).focus();
    render("chat-b");
    expect(document.activeElement).toBe(textarea);
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("não rouba o foco externo em atualizações da mesma conversa", () => {
    const externalButton = document.createElement("button");
    document.body.append(externalButton);
    try {
      render();
      externalButton.focus();
      render();
      expect(document.activeElement).toBe(externalButton);
    } finally {
      externalButton.remove();
    }
  });

  it("não foca o painel secundário/inativo, mas foca quando ele é ativado", () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    render("chat-a", false);
    expect(focus).not.toHaveBeenCalled();
    render("chat-a", true);
    expect(document.activeElement).toBe(container.querySelector("textarea"));
    expect(focus).toHaveBeenCalledTimes(1);
  });
  it("desfoca o compositor ao abrir o perfil e não reabre o teclado ao fechar o perfil", () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    render("chat-a", true, false);
    const textarea = container.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);
    expect(focus).toHaveBeenCalledTimes(1);

    render("chat-a", true, true);
    expect(document.activeElement).not.toBe(textarea);

    render("chat-a", true, false);
    expect(document.activeElement).not.toBe(textarea);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("mantém o compositor sem foco no perfil e volta a focar quando uma nova conversa é aberta", () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    render("chat-a", true, true);
    expect(focus).not.toHaveBeenCalled();
    render("chat-b", true, false);
    expect(document.activeElement).toBe(container.querySelector("textarea"));
    expect(focus).toHaveBeenCalledTimes(1);
  });

});
