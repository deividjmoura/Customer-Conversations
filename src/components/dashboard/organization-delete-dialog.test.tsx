// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganizationDeleteDialog } from "./organization-delete-dialog";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const PREFLIGHT = {
  organizationName: "Empresa de teste",
  organizationSlug: "empresa-teste-4f3a",
  members: 2,
  connections: 1,
  conversations: 4,
  messages: 12,
  storageObjects: 3,
  blockers: [],
};

function json(payload: unknown) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("OrganizationDeleteDialog clipboard", () => {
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
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "clipboard");
    window.history.replaceState({}, "", "/");
  });

  it("copia exatamente a identificação exibida no diálogo de exclusão da conta", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(PREFLIGHT));

    act(() => root.render(
      <OrganizationDeleteDialog open onClose={vi.fn()} onDeleted={vi.fn()} />,
    ));
    await flush();

    const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((item) => item.textContent?.includes("Copiar identificação"));
    expect(button).toBeTruthy();
    act(() => button?.click());
    await flush();

    expect(writeText).toHaveBeenCalledWith(PREFLIGHT.organizationSlug);
    expect(document.body.textContent).toContain("Identificação copiada.");
  });
});
