// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoDashboardData, getDemoMessages } from "@/lib/data/demo-data";
import type { Message } from "@/lib/types";
import { ConversationPanel } from "./conversation-panel";

const noop = () => undefined;
const conversation = getDemoDashboardData().conversations[0];
const sample = getDemoMessages(conversation.id)[0];
const src = "https://storage.example/signed/attachment";

describe("ConversationPanel — abertura e mídia", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(noop);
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
  async function render(messageType: Message["message_type"], status: Message["media_download_status"] = "ready", active = true) {
    await act(async () => root.render(
      <ConversationPanel
        conversation={conversation}
        messages={[{ ...sample, id: "media-test", message_type: messageType, media_download_status: status }]}
        tags={[]} quickReplies={[]} loading={false} loadingOlder={false} hasMore={false}
        error={null} mode="supabase" infoOpen={false} active={active}
        onBack={noop} onLogout={noop} onClose={noop} onMinimize={noop} onToggleInfo={noop} onLoadOlder={noop} onRetry={noop}
        onSendMessage={async () => undefined}
      />,
    ));
  }

  it("mantém somente a pesquisa entre as ações do cabeçalho da conversa", async () => {
    await render("text");
    const header = container.querySelector("header");
    expect(header?.querySelector('button[aria-label="Pesquisar na conversa"]')).toBeTruthy();
    expect(header?.querySelector('button[aria-label="Sair da conta"]')).toBeNull();
    expect(header?.querySelector('button[aria-label="Ver mídia e documentos"]')).toBeNull();
    expect(header?.querySelector('button[aria-label="Menu da conversa"]')).toBeNull();
    expect(header?.querySelector('button[aria-label="Dividir visualização"]')).toBeNull();
  });

  it.each(["image", "video"] as const)("foca o compositor e expande %s obtida do endpoint privado", async (kind) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ url: src })));
    await render(kind);
    expect(document.activeElement).toBe(container.querySelector("textarea"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/conversations/${conversation.id}/messages/media-test/media`, { cache: "no-store" });
    const button = container.querySelector(`button[aria-label="Ampliar ${kind === "image" ? "imagem" : "vídeo"}"]`) as HTMLButtonElement;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector(kind === "image" ? "img" : "video")?.getAttribute("src")).toBe(src);
  });

  it("mídia indisponível continua com placeholder sem ação quebrada", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await render("image", "failed");
    expect(container.textContent).toContain("indisponível");
    expect(container.querySelector('[aria-haspopup="dialog"][aria-label="Ampliar imagem"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("chat secundário inativo não rouba o cursor", async () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    await render("text", null, false);
    expect(focus).not.toHaveBeenCalled();
  });

  it("documento de entrada busca URL assinada no endpoint privado e habilita o download (cobertura #69)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ url: src })),
    );
    await act(async () => root.render(
      <ConversationPanel
        conversation={conversation}
        messages={[{
          ...sample,
          id: "doc-inbound",
          message_type: "document",
          direction: "inbound",
          content: null,
          media_download_status: "ready",
          media_filename: "contrato-assinado.pdf",
          media_size_bytes: 153600,
        }]}
        tags={[]} quickReplies={[]} loading={false} loadingOlder={false} hasMore={false}
        error={null} mode="supabase" infoOpen={false} active={true}
        onBack={noop} onClose={noop} onMinimize={noop} onToggleInfo={noop} onLoadOlder={noop} onRetry={noop}
        onSendMessage={async () => undefined}
      />,
    ));

    // Mesmo caminho autenticado de image/video/audio: nenhum bucket público.
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/conversations/${conversation.id}/messages/doc-inbound/media`,
      { cache: "no-store" },
    );
    const chip = container.querySelector("p[title='contrato-assinado.pdf']")!;
    expect(chip.textContent).toContain("contrato");
    const link = container.querySelector('a[aria-label="Baixar documento"]') as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(src);
    expect(link.getAttribute("download")).toBe("contrato-assinado.pdf");
    expect(container.textContent).toContain("150,0 KB");
  });

  it("documento com mídia ainda pendente mostra 'preparando' sem link quebrado", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({}), { status: 202 }),
    );
    await act(async () => root.render(
      <ConversationPanel
        conversation={conversation}
        messages={[{
          ...sample,
          id: "doc-pending",
          message_type: "document",
          direction: "inbound",
          content: null,
          media_download_status: "pending",
          media_filename: "planilha.xlsx",
        }]}
        tags={[]} quickReplies={[]} loading={false} loadingOlder={false} hasMore={false}
        error={null} mode="supabase" infoOpen={false} active={true}
        onBack={noop} onClose={noop} onMinimize={noop} onToggleInfo={noop} onLoadOlder={noop} onRetry={noop}
        onSendMessage={async () => undefined}
      />,
    ));
    expect(fetchMock).toHaveBeenCalled();
    expect(container.querySelector('a[aria-label="Baixar documento"]')).toBeNull();
    expect(container.textContent).toContain("preparando");
  });

  it("mostra identidade e número formatado sem inventar presença, e abre detalhes pelo clique", async () => {
    const onToggleInfo = vi.fn();
    await act(async () => root.render(
      <ConversationPanel
        conversation={conversation}
        messages={[]}
        tags={[]}
        quickReplies={[]}
        loading={false}
        loadingOlder={false}
        hasMore={false}
        error={null}
        mode="supabase"
        infoOpen={false}
        onBack={noop}
        onClose={noop}
        onMinimize={noop}
        onToggleInfo={onToggleInfo}
        onLoadOlder={noop}
        onRetry={noop}
      />
    ));
    const header = container.querySelector("header");
    const detailsButton = header?.querySelector('button[aria-controls="customer-info-drawer"]') as HTMLButtonElement | null;
    expect(detailsButton).toBeTruthy();
    expect(detailsButton?.querySelector("[data-contact-name]")?.textContent?.trim()).toBe(conversation.customer_name);
    expect(header?.textContent).not.toContain("online");
    expect(header?.textContent).not.toContain("digitando");
    expect(header?.textContent).not.toContain("Business");
    await act(async () => detailsButton?.click());
    expect(onToggleInfo).toHaveBeenCalledTimes(1);
  });
});
