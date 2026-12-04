// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropdownMenu, type MenuItem } from "./menu";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const ITEMS: MenuItem[] = [
  { label: "Redefinir sessão", onSelect: () => undefined },
  { label: "Indisponível", onSelect: () => undefined, disabled: true },
  { label: "Excluir conexão", onSelect: () => undefined, tone: "danger" },
  { label: "Último", onSelect: () => undefined, disabled: true },
];

describe("DropdownMenu", () => {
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
  });

  async function render(items: MenuItem[] = ITEMS) {
    await act(async () => {
      root.render(<DropdownMenu items={items} label="Ações da conexão" />);
    });
    const trigger = document.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    // O foco inicial do menu é agendado em setTimeout(0). Aguarda (polling)
    // até que o menu esteja aberto e o foco inicial aplicado. Um sleep fixo
    // de 5ms era flaky sob load (CI): o timer pode demorar mais, então faz
    // um loop com `act` (que flusha os timers do jsdom) até a condição dar.
    await act(async () => {
      for (let i = 0; i < 20; i += 1) {
        const menu = document.querySelector('[role="menu"]');
        const focused = document.activeElement;
        if (menu && focused instanceof HTMLElement && focused.getAttribute("role") === "menuitem") {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
    return trigger;
  }

  function key(element: Element, keyName: string, shift = false) {
    act(() => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true, shiftKey: shift }),
      );
    });
  }

  it("anexa o ref do gatilho e devolve o foco a ele no Escape", async () => {
    const trigger = await render();
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu).toBeTruthy();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("abre no primeiro item habilitado e pula desabilitados nas setas", async () => {
    await render();

    const items = Array.from(document.querySelectorAll('[role="menuitem"]')) as HTMLButtonElement[];
    // itemRefs[0] é "Redefinir sessão" (habilitado); "Indisponível" é disabled.
    expect(document.activeElement).toBe(items[0]);

    key(document.querySelector('[role="menu"]')!, "ArrowDown");
    expect(document.activeElement).toBe(items[2]);

    key(document.querySelector('[role="menu"]')!, "ArrowUp");
    expect(document.activeElement).toBe(items[0]);
  });

  it("Home e End navegam para o primeiro e último item habilitado", async () => {
    await render();
    const menu = document.querySelector('[role="menu"]')!;
    const items = Array.from(document.querySelectorAll('[role="menuitem"]')) as HTMLButtonElement[];

    key(menu, "End");
    expect(document.activeElement).toBe(items[2]);

    key(menu, "Home");
    expect(document.activeElement).toBe(items[0]);
  });

  it("não navega para itens desabilitados que antecedem o primeiro habilitado", async () => {
    const items: MenuItem[] = [
      { label: "Bloqueado", onSelect: () => undefined, disabled: true },
      { label: "Disponível", onSelect: () => undefined },
    ];
    await render(items);
    const items2 = Array.from(document.querySelectorAll('[role="menuitem"]')) as HTMLButtonElement[];
    expect(document.activeElement).toBe(items2[1]);
  });

  it("gatilho customizado recebe aria-expanded/haspopup e clique (antes ficavam num span)", () => {
    const spy = vi.fn();
    function Harness() {
      return (
        <DropdownMenu
          items={[{ label: "Ação", onSelect: () => undefined }]}
          trigger={
            <button type="button" onClick={spy} data-testid="custom">
              Abrir
            </button>
          }
        />
      );
    }
    act(() => root.render(<Harness />));
    const custom = document.querySelector('[data-testid="custom"]') as HTMLElement & {
      getAttribute: (n: string) => string | null;
    };
    expect(custom.getAttribute("aria-expanded")).toBe("false");
    expect(custom.getAttribute("aria-haspopup")).toBe("menu");
    act(() => custom.click());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(custom.getAttribute("aria-expanded")).toBe("true");
    // Escape devolve o foco ao gatilho customizado (via containerRef).
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.activeElement).toBe(custom);
  });
  it("renderiza o menu em portal fora de ancestrais com overflow", async () => {
    container.style.overflow = "hidden";
    container.style.maxHeight = "60px";
    const onSelect = vi.fn();
    const trigger = await render([{ label: "Renomear", onSelect }]);
    const menu = document.body.querySelector('[role="menu"]') as HTMLDivElement;
    expect(menu).toBeTruthy();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className).toContain("fixed");
    expect(menu.style.visibility).toBe("visible");

    const item = menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    act(() => item.click());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).not.toBeNull();
    expect(trigger).toBeTruthy();
  });

});
