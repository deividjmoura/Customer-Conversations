// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DeleteMessageDialog } from "./delete-message-dialog";
import type { Message } from "@/lib/types";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org-1",
    conversation_id: "conv-1",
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

describe("DeleteMessageDialog (#145)", () => {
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

  async function render(open: boolean, message: Message | null, onConfirm?: (m: Message) => Promise<{ ok: boolean; error?: string }>) {
    await act(async () =>
      root.render(
        <DeleteMessageDialog
          open={open}
          message={message}
          onClose={() => undefined}
          onConfirm={onConfirm ?? (async () => ({ ok: true }))}
        />,
      ),
    );
  }

  it("exibe o escopo real: exclusão local apenas, WhatsApp preservado", async () => {
    await render(true, makeMessage());
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    const text = dialog?.textContent ?? "";
    expect(text).toContain("Excluir mensagem");
    expect(text).toContain("painel local");
    expect(text).toContain("permanecerá no WhatsApp");
    const confirmBtn = Array.from(dialog?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.includes("Excluir do painel"),
    );
    expect(confirmBtn).toBeTruthy();
  });

  it("chama onConfirm ao confirmar a exclusão", async () => {
    const onConfirm = vi.fn().mockResolvedValue({ ok: true });
    await render(true, makeMessage(), onConfirm);
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const confirmBtn = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Excluir do painel"),
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    await act(async () => confirmBtn.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0].id).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("não chama onConfirm e mostra erro quando a exclusão falha", async () => {
    const onConfirm = vi.fn().mockResolvedValue({ ok: false, error: "Mensagem não encontrada." });
    await render(true, makeMessage(), onConfirm);
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const confirmBtn = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Excluir do painel"),
    ) as HTMLButtonElement;
    await act(async () => confirmBtn.click());
    await act(async () => {});
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(dialog.textContent).toContain("Mensagem não encontrada");
  });

  it("não renderiza conteúdo quando fechado", async () => {
    await render(false, null);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
