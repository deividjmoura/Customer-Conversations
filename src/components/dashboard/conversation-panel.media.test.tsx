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
        onBack={noop} onClose={noop} onMinimize={noop} onToggleInfo={noop} onLoadOlder={noop} onRetry={noop}
        onSendMessage={async () => undefined}
      />,
    ));
  }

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
  it("mantém somente foto e nome no cabeçalho e abre detalhes pelo clique", async () => {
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
    expect(detailsButton?.querySelector(".text-base")?.textContent?.trim()).toBe(conversation.customer_name);
    if (conversation.customer_phone) expect(header?.textContent).not.toContain(conversation.customer_phone);
    expect(header?.textContent).not.toContain("Business");
    await act(async () => detailsButton?.click());
    expect(onToggleInfo).toHaveBeenCalledTimes(1);
  });
});
