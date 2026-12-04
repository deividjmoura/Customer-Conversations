// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { Select, type SelectOption } from "./inputs";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const OPTIONS: SelectOption[] = [
  { value: "off", label: "Off (indisponível)", disabled: true },
  { value: "today", label: "Hoje" },
  { value: "week", label: "Últimos 7 dias" },
];

describe("Select (combobox + listbox)", () => {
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

  function Harness({ options, onValueChange }: { options: SelectOption[]; onValueChange?: (v: string) => void }) {
    return <Select aria-label="Filtrar" options={options} onValueChange={onValueChange} />;
  }

  async function render(options: SelectOption[] = OPTIONS, onValueChange?: (v: string) => void) {
    await act(async () => {
      root.render(<Harness options={options} onValueChange={onValueChange} />);
    });
    const trigger = document.querySelector('[role="combobox"]') as HTMLButtonElement;
    return trigger;
  }

  function key(element: Element, keyName: string) {
    act(() => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }),
      );
    });
  }

  it("não seleciona options[0] quando ela está desabilitada (cai na primeira habilitada)", async () => {
    const trigger = await render();
    expect(trigger.textContent).not.toContain("indisponível");
    expect(trigger.textContent).toContain("Hoje");

    act(() => trigger.click());
    const listbox = document.querySelector('[role="listbox"]')!;
    expect(listbox).toBeTruthy();
    const active = document.getElementById(`${listbox.id}-opt-1`);
    expect(active?.getAttribute("aria-selected")).toBe("true");
    expect(trigger.getAttribute("aria-activedescendant")).toBe(`${listbox.id}-opt-1`);
  });

  it("seleciona opção por click puro (cursor virtual de tecnologia assistiva)", async () => {
    const onChange = vi.fn();
    const trigger = await render(OPTIONS, onChange);
    act(() => trigger.click());

    const options = Array.from(document.querySelectorAll('[role="option"]')) as HTMLElement[];
    const target = options.find((opt) => opt.textContent === "Últimos 7 dias")!;
    // Sem mousedown: apenas o click que leitores de tela emulam.
    act(() => target.click());

    expect(onChange).toHaveBeenCalledWith("week");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.textContent).toContain("Últimos 7 dias");
    expect(document.activeElement).toBe(trigger);
  });

  it("click em opção desabilitada não seleciona", async () => {
    const onChange = vi.fn();
    const trigger = await render(OPTIONS, onChange);
    act(() => trigger.click());
    const options = Array.from(document.querySelectorAll('[role="option"]')) as HTMLElement[];
    const disabled = options.find((opt) => opt.textContent?.includes("indisponível"))!;
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    act(() => disabled.click());
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  });

  it("navegação com setas pula opções desabilitadas", async () => {
    const trigger = await render();
    act(() => trigger.click());
    const listboxId = document.querySelector('[role="listbox"]')!.id;

    key(trigger, "ArrowDown");
    expect(trigger.getAttribute("aria-activedescendant")).toBe(`${listboxId}-opt-2`);

    key(trigger, "ArrowUp");
    // Volta para a ativa atual (1) — nunca para a 0 (desabilitada).
    expect(trigger.getAttribute("aria-activedescendant")).toBe(`${listboxId}-opt-1`);
  });
  it("renderiza a lista em portal fora de ancestrais com overflow e usa posicionamento fixed", async () => {
    await act(async () => {
      root.render(
        <div style={{ overflow: "hidden", maxHeight: 80 }}>
          <Select aria-label="Filtrar" options={OPTIONS} />
        </div>,
      );
    });
    const trigger = document.querySelector('[role="combobox"]') as HTMLButtonElement;
    act(() => trigger.click());
    const listbox = document.querySelector('[role="listbox"]') as HTMLDivElement;
    expect(listbox).toBeTruthy();
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.style.position).toBe("fixed");
    expect(listbox.style.visibility).toBe("visible");
  });

});
