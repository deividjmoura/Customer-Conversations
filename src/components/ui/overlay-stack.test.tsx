// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { Dialog } from "./overlay";
import { Popover } from "./popover";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/**
 * Regressão do empilhamento real do produto (TagManager/QuickReplyManager
 * abrindo ConfirmDialog sobre um Dialog, e Select/DropdownMenu/popover dentro
 * de diálogo): a pilha global de camadas garante que apenas o TOPO responde a
 * Escape/Tab e que o scroll do body só é liberado quando o último diálogo fecha.
 */
describe("Pilha de camadas overlay (Dialog + Popover)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    document.body.style.overflow = "";
  });

  function StackHarness() {
    const [outerOpen, setOuterOpen] = useState(true);
    const [innerOpen, setInnerOpen] = useState(true);
    return (
      <>
        <Dialog open={outerOpen} onClose={() => setOuterOpen(false)} title="Gerenciar etiquetas">
          <button type="button" onClick={() => setInnerOpen(true)}>
            Abrir confirmação
          </button>
        </Dialog>
        <Dialog open={innerOpen} onClose={() => setInnerOpen(false)} title="Confirmar exclusão">
          <button type="button">Excluir de vez</button>
        </Dialog>
      </>
    );
  }

  function escape() {
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  }

  function tab(shift = false) {
    act(() => {
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
        shiftKey: shift,
      });
      document.dispatchEvent(event);
      // jsdom não move o foco nativamente; quando o trap consome o evento ele
      // já reposicionou o foco (defaultPrevented).
      void event.defaultPrevented;
    });
  }

  it("Escape fecha apenas o diálogo do topo e o body só é liberado quando a pilha esvazia", () => {
    act(() => root.render(<StackHarness />));
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
    expect(document.body.style.overflow).toBe("hidden");

    escape();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.body.style.overflow).toBe("hidden");

    escape();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    expect(document.body.style.overflow).toBe("");
  });

  it("devolve o foco ao diálogo externo quando o interno fecha", () => {
    act(() => root.render(<StackHarness />));
    const [outerPanel, innerPanel] = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    escape();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.activeElement).toBe(outerPanel.querySelector("button"));
    expect(document.body.contains(innerPanel)).toBe(false);
  });

  it("Tab não deixa o foco escapar do diálogo do topo (empilhado)", () => {
    act(() => root.render(<StackHarness />));
    const [outerPanel, innerPanel] = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const outerButton = outerPanel.querySelector("button")!;
    const innerButton = innerPanel.querySelector("button")!;
    innerButton.focus();

    // Topo = interno: o Tab fica no interno (wrap entre os focáveis dele:
    // botão "Excluir de vez" + botão Fechar do header).
    tab();
    expect(innerPanel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(outerButton);
    tab(true);
    expect(innerPanel.contains(document.activeElement)).toBe(true);

    escape();
    // Agora o topo é o externo.
    tab();
    expect(outerPanel.contains(document.activeElement)).toBe(true);
  });

  it("Escape dentro de diálogo fecha o popover aberto antes do diálogo", () => {
    const spy = vi.fn();
    function Harness() {
      const [popoverOpen, setPopoverOpen] = useState(false);
      // No produto o popover abre por interação DEPOIS do diálogo; o efeito
      // de abertura reproduz essa ordem (efeitos de filhos rodam antes dos do
      // pai no mesmo commit, o que inverteria a pilha artificialmente).
      useEffect(() => {
        setPopoverOpen(true);
      }, []);
      const [dialogOpen, setDialogOpen] = useState(true);
      return (
        <Dialog
          open={dialogOpen}
          onClose={() => {
            spy("dialog");
            setDialogOpen(false);
          }}
          title="Filtros"
        >
          <div className="relative">
            <button type="button">Gatilho</button>
            <Popover
              open={popoverOpen}
              onClose={() => {
                spy("popover");
                setPopoverOpen(false);
              }}
            >
              <button type="button">Opção do popover</button>
            </Popover>
          </div>
        </Dialog>
      );
    }
    act(() => root.render(<Harness />));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    escape();
    expect(spy).toHaveBeenCalledWith("popover");
    expect(spy).not.toHaveBeenCalledWith("dialog");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    escape();
    expect(spy).toHaveBeenCalledWith("dialog");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("consome o Escape sem propagar para listeners de gaveta/shell em borbulha", () => {
    const shellListener = vi.fn();
    document.addEventListener("keydown", shellListener);
    try {
      act(() => root.render(<StackHarness />));
      escape();
      expect(shellListener).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", shellListener);
    }
  });
});
