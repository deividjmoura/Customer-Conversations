// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DeliveryStatus, type DeliveryState } from "./DeliveryStatus";
import { MessageContent } from "./MessageContent";
import { MessageComposer } from "./message-composer";
import { ContactInfo } from "./ContactInfo";
import { getDemoDashboardData, getDemoMessages } from "@/lib/data/demo-data";

describe("WhatsApp presentation contract", () => {
  it.each(["pending", "sent", "persist_pending", "completed", "ambiguous", "delivered", "read", "failed"] as DeliveryState[])("renders accessible %s without manufacturing read receipts", (status) => {
    const html = renderToStaticMarkup(<DeliveryStatus status={status} />);
    expect(html).toContain('role="img"');
    expect(html.includes("text-wa-check-read")).toBe(status === "read");
    if (status === "completed" || status === "persist_pending") expect(html).not.toContain('aria-label="Lida"');
  });
  it("formats a safe subset of WhatsApp text, never raw HTML", () => {
    const html = renderToStaticMarkup(<MessageContent text={'*negrito* _itálico_ ~riscado~ `código` <img onerror="alert(1)">'} />);
    expect(html).toContain("<strong>negrito</strong>");
    expect(html).toContain("<em>itálico</em>");
    expect(html).toContain("<s>riscado</s>");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
  });
  it("reuses private attachment resolution in contact resources rather than linking to JSON API responses", () => {
    const conversation = getDemoDashboardData().conversations[0];
    const html = renderToStaticMarkup(<ContactInfo conversation={conversation} messages={getDemoMessages(conversation.id)} tags={[]} mode="demo" onTagsChanged={() => undefined} />);
    expect(html).toContain("Somente mensagens carregadas");
    expect(html).not.toContain("Exportar histórico carregado");
    expect(html).not.toContain('href="/api/');
    expect(html).not.toContain("Bloquear");
    expect(html).not.toContain("Excluir");
    expect(html).toContain("<details open=");
  });
  it("toolbar inserts quick replies and emoji only into the draft, and switches mic to send", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const send = vi.fn(); const sendMedia = vi.fn();
    try {
      await act(async () => root.render(<MessageComposer quickReplies={getDemoDashboardData().quickReplies} onSendMessage={send} onSendMedia={sendMedia} />));
      expect(container.querySelector('[aria-label="Gravar áudio"]')).not.toBeNull();
      await act(async () => (container.querySelector('[aria-label="Abrir respostas rápidas"]') as HTMLButtonElement).click());
      await act(async () => (document.body.querySelector('[role="dialog"][aria-label="Respostas rápidas"] button') as HTMLButtonElement).click());
      const textarea = container.querySelector("textarea")!;
      const before = textarea.value;
      expect(before).toBe(getDemoDashboardData().quickReplies[0].content);
      expect(container.querySelector('[aria-label="Gravar áudio"]')).toBeNull();
      expect(container.querySelector('[aria-label="Enviar mensagem"]')).not.toBeNull();
      textarea.setSelectionRange(before.length, before.length);
      await act(async () => (container.querySelector('[aria-label="Inserir emoji"]') as HTMLButtonElement).click());
      await act(async () => (document.body.querySelector('[aria-label="Inserir 😀"]') as HTMLButtonElement).click());
      expect(textarea.value).toBe(`${before}😀`);
      expect(send).not.toHaveBeenCalled(); expect(sendMedia).not.toHaveBeenCalled();
      const attachButton = container.querySelector('[aria-label="Anexar arquivo"]') as HTMLButtonElement;
      const menuAnchor = attachButton.parentElement as HTMLElement;
      Object.defineProperty(menuAnchor, "getBoundingClientRect", {
        configurable: true,
        value: () => ({ top: 720, bottom: 760, left: 16, right: 56, width: 40, height: 40, x: 16, y: 720, toJSON: () => ({}) }),
      });
      await act(async () => attachButton.click());
      const attachmentMenu = document.body.querySelector('[role="menu"]') as HTMLDivElement;
      expect(attachmentMenu.className).toContain("fixed");
      expect(Number.parseFloat(attachmentMenu.style.top)).toBeLessThan(720);
    } finally {
      act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
    }
  });
});
