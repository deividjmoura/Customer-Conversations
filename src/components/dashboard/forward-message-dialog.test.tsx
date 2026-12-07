// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  ForwardMessageDialog,
  getTargetEligibility,
  isMessageForwardable,
} from "./forward-message-dialog";
import type { ConversationSummary, Message } from "@/lib/types";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org-1",
    conversation_id: "conv-source",
    external_message_id: "ext-1",
    direction: "inbound",
    message_type: "text",
    content: "Orçamento aprovado pelo cliente",
    media_url: null,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    media_download_status: null,
    status: "read",
    sender_name: "Cliente",
    sent_at: "2026-12-03T01:00:00.000Z",
    created_at: "2026-12-03T01:00:00.000Z",
    ...overrides,
  };
}

function makeConv(id: string, overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id,
    organization_id: "org-1",
    status: "open",
    unread_count: 0,
    last_message_at: "2026-12-03T01:00:00.000Z",
    created_at: "2026-12-03T00:00:00.000Z",
    customer_name: `Cliente ${id}`,
    customer_phone: "+5547999990001",
    customer_avatar: null,
    chat_type: "direct",
    seller_id: "seller-1",
    seller_name: "Vendedor A",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+5547988880000",
    connection_type: "business",
    connection_status: "connected",
    message_count: 3,
    last_message_content: "Olá",
    last_message_type: "text",
    ...overrides,
  };
}

describe("ForwardMessageDialog & helpers", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
  });

  it("valida elegibilidade de mensagens e conversas de destino", () => {
    expect(isMessageForwardable(makeMessage()).allowed).toBe(true);
    expect(isMessageForwardable(makeMessage({ content: "   " })).allowed).toBe(false);
    expect(
      isMessageForwardable(makeMessage({ message_type: "system" as unknown as Message["message_type"] })).allowed,
    ).toBe(false);
    expect(
      isMessageForwardable(
        makeMessage({ message_type: "document", media_download_status: "pending" }),
      ).allowed,
    ).toBe(false);
    expect(
      isMessageForwardable(
        makeMessage({ message_type: "document", media_download_status: "ready" }),
      ).allowed,
    ).toBe(true);

    expect(getTargetEligibility(makeConv("c1")).eligible).toBe(true);
    expect(getTargetEligibility(makeConv("c2", { chat_type: "group" })).eligible).toBe(false);
    expect(
      getTargetEligibility(makeConv("c3", { connection_status: "disconnected" })).eligible,
    ).toBe(false);
  });

  it("filtra destinos, bloqueia conexões desconectadas/grupos e mantém requestId idempotente em retry", async () => {
    const onConfirm = vi
      .fn()
      .mockResolvedValueOnce({
        succeededIds: ["conv-target-ok"],
        failed: [{ targetId: "conv-target-second", error: "Falha momentânea" }],
      })
      .mockResolvedValueOnce({ succeededIds: ["conv-target-second"], failed: [] });
    const onClose = vi.fn();

    const conversations = [
      makeConv("conv-target-ok", {
        customer_name: "Marina Silva",
        customer_phone: "+5547991112222",
      }),
      makeConv("conv-target-second", {
        customer_name: "João Souza",
        customer_phone: "+5547991113333",
      }),
      makeConv("conv-source", {
        customer_name: "Conversa atual",
      }),
      makeConv("conv-disconnected", {
        customer_name: "Carlos Offline",
        connection_status: "disconnected",
      }),
      makeConv("conv-group", {
        customer_name: "Grupo Vendas",
        chat_type: "group",
      }),
    ];

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <ForwardMessageDialog
          open
          message={makeMessage()}
          sourceConversationId="conv-source"
          conversations={conversations}
          onClose={onClose}
          onConfirm={onConfirm}
        />,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.className).toContain("sm:max-w-[760px]");
    expect(dialog.querySelector("footer")?.textContent).toContain("Encaminhar");
    expect(dialog.querySelector("footer > div")?.className).toContain("flex-col-reverse");
    expect(dialog.querySelector('[role="listbox"]')?.className).toContain("overscroll-contain");
    expect(dialog.textContent).toContain("Orçamento aprovado pelo cliente");
    expect(dialog.textContent).toContain("Conexão desconectada");
    expect(dialog.textContent).toContain("Grupo — sem envio pelo painel");

    const options = Array.from(dialog.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
    const marinaBtn = options.find((btn) => btn.textContent?.includes("Marina Silva"))!;
    const carlosBtn = options.find((btn) => btn.textContent?.includes("Carlos Offline"))!;
    const sourceBtn = options.find((btn) => btn.textContent?.includes("Conversa atual"))!;
    expect(marinaBtn.disabled).toBe(false);
    expect(carlosBtn.disabled).toBe(true);
    expect(sourceBtn.disabled).toBe(true);

    const secondBtn = options.find((btn) => btn.textContent?.includes("João Souza"))!;
    await act(async () => {
      marinaBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      secondBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const confirmBtn = Array.from(dialog.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Encaminhar para 2 contato(s)"),
    )!;
    expect(confirmBtn).toBeTruthy();

    await act(async () => {
      confirmBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(dialog.textContent).toContain("Falha momentânea");
    expect(dialog.textContent).toContain("Enviado com sucesso");
    expect(dialog.textContent).toContain("Marina Silva");
    expect(onClose).not.toHaveBeenCalled();

    const firstRequestIds = onConfirm.mock.calls[0][1] as Record<string, string>;
    expect(onConfirm.mock.calls[0][0]).toEqual(["conv-target-ok", "conv-target-second"]);

    const retryBtn = Array.from(dialog.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Tentar novamente (1)"),
    )!;
    expect(retryBtn).toBeTruthy();
    await act(async () => {
      retryBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm.mock.calls[1][0]).toEqual(["conv-target-second"]);
    expect((onConfirm.mock.calls[1][1] as Record<string, string>)["conv-target-second"])
      .toBe(firstRequestIds["conv-target-second"]);
    expect(onClose).not.toHaveBeenCalled();
    const finishBtn = Array.from(dialog.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Concluir"),
    )!;
    expect(finishBtn).toBeTruthy();
    await act(async () => finishBtn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
