// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { Popover } from "./popover";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

describe("Popover", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function Harness({
    onCloseSpy,
    triggerLabel = "Gatilho",
  }: {
    onCloseSpy?: (restore?: boolean) => void;
    triggerLabel?: string;
  }) {
    const [open, setOpen] = useState(true);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    return (
      <div ref={anchorRef} className="relative">
        <button ref={triggerRef} type="button" onClick={() => setOpen((v) => !v)}>
          {triggerLabel}
        </button>
        <Popover
          open={open}
          onClose={(restore) => {
            onCloseSpy?.(restore);
            setOpen(false);
          }}
          anchorRef={anchorRef}
          triggerRef={triggerRef}
        >
          <button type="button">Opção</button>
        </Popover>
      </div>
    );
  }

  function openPanel(): HTMLElement {
    return document.querySelector(".animate-popover-in")!;
  }

  it("fecha com mousedown e touchstart fora do painel (telas táteis)", () => {
    const spy = vi.fn();
    act(() => root.render(<Harness onCloseSpy={spy} />));
    expect(openPanel()).toBeTruthy();

    act(() => {
      document.body.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true }),
      );
    });
    expect(spy).toHaveBeenCalledWith(false);

    // Remonta com nova key: render do mesmo tipo preserva o estado (open=false).
    act(() => root.render(<Harness key="segundo" onCloseSpy={spy} />));
    expect(openPanel()).toBeTruthy();
    act(() => {
      document.body.dispatchEvent(
        new TouchEvent("touchstart", { bubbles: true }),
      );
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("não fecha quando o toque ocorre dentro do painel ou do gatilho", () => {
    const spy = vi.fn();
    act(() => root.render(<Harness onCloseSpy={spy} />));
    const panel = openPanel();
    act(() => {
      panel.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
    });
    act(() => {
      document
        .querySelector("button")!
        .dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Escape fecha o popover, devolve o foco ao gatilho e consome o evento", () => {
    const spy = vi.fn();
    act(() => root.render(<Harness onCloseSpy={spy} />));
    const trigger = document.querySelector("button")!;
    const bubbleListener = vi.fn();
    document.addEventListener("keydown", bubbleListener);
    try {
      act(() => {
        const event = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        document.dispatchEvent(event);
        // O handler da camada roda em captura e consome o evento.
        expect(event.defaultPrevented).toBe(true);
      });
      expect(spy).toHaveBeenCalledWith(true);
      expect(document.activeElement).toBe(trigger);
      expect(bubbleListener).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", bubbleListener);
    }
  });

  it("painel não usa overflow-hidden (não corta Select aninhado nos filtros)", () => {
    act(() => root.render(<Harness />));
    const panel = openPanel();
    expect(panel.className).not.toContain("overflow-hidden");
    // Consumidores que precisam rolar adicionam o próprio overflow (Select,
    // menu +N do dock): aqui é só o contêiner base.
    expect(panel.className).toContain("rounded-md");
  });
});
