// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpandableMedia } from "./expandable-media";

const src = "https://storage.example/private/signed-test-media?token=example";

describe("ExpandableMedia", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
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
  function render(kind: "image" | "video" = "image", onError = vi.fn(), isGif = false) {
    act(() => root.render(<ExpandableMedia src={src} kind={kind} alt="Anexo de teste" filename="anexo" onError={onError} isGif={isGif} />));
    return container.querySelector("button")!;
  }
  function open(button: HTMLButtonElement) {
    button.focus();
    act(() => button.click());
    return document.querySelector('[role="dialog"]') as HTMLElement;
  }

  it("abre imagem em modal com a mesma URL assinada e fecha com Escape restaurando foco", () => {
    const button = render();
    expect(button.getAttribute("aria-label")).toBe("Ampliar imagem");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const dialog = open(button);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe(src);
    expect(dialog.querySelector("img")?.className).toContain("object-contain");
    expect(document.body.style.overflow).toBe("hidden");
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(document.body.style.overflow).toBe("");
  });

  it.each(["close", "backdrop"])("fecha pelo controle %s", (method) => {
    const dialog = open(render());
    const target = method === "close"
      ? dialog.querySelector('button[aria-label="Fechar"]')
      : dialog.parentElement?.firstElementChild;
    act(() => (target as HTMLElement).click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("expande vídeo com controles e remove o player ao fechar", () => {
    const button = render("video");
    const preview = container.querySelector("video")!;
    expect(preview.controls).toBe(false);
    expect(preview.muted).toBe(true);
    const dialog = open(button);
    expect(preview.pause).toHaveBeenCalledTimes(1);
    const player = dialog.querySelector("video")!;
    expect(player.src).toBe(src);
    expect(player.controls).toBe(true);
    expect(player.autoplay).toBe(true);
    expect(player.muted).toBe(false);
    act(() => (dialog.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click());
    expect(player.isConnected).toBe(false);
  });

  it("preserva animações GIF em vídeo sem som", () => {
    const dialog = open(render("video", vi.fn(), true));
    const player = dialog.querySelector("video")!;
    expect(player.loop).toBe(true);
    expect(player.muted).toBe(true);
    act(() => (dialog.querySelector('button[aria-label="Fechar"]') as HTMLButtonElement).click());
    expect(container.querySelector("video")!.play).toHaveBeenCalledTimes(1);
  });

  it("mantém o foco de teclado dentro do modal incluindo controles de vídeo", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    const dialog = open(render("video"));
    const player = dialog.querySelector("video")!;
    // Em browsers, controles nativos são focáveis; jsdom precisa do tabindex.
    player.tabIndex = 0;
    player.focus();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(dialog.querySelector('button[aria-label="Fechar"]'));
  });

  it("fecha e aciona recuperação existente quando a mídia assinada falha", () => {
    const onError = vi.fn();
    const dialog = open(render("image", onError));
    act(() => dialog.querySelector("img")!.dispatchEvent(new Event("error")));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
