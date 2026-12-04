// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./overlay";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

function Harness({ historyAware = true }: { historyAware?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      historyAware={historyAware}
      title="Teste"
    >
      Conteúdo
    </Dialog>
  );
}

describe("Dialog browser history", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.history.replaceState({ root: true }, "", "/dashboard");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.history.replaceState({}, "", "/");
    vi.restoreAllMocks();
  });

  it("fecha somente o diálogo superior quando o usuário usa Voltar", async () => {
    await act(async () => root.render(<Harness />));
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
    expect(window.history.state.__ccDialogHistoryId).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { root: true } }));
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("permite diálogos de confirmação que não criam entradas extras no histórico", async () => {
    await act(async () => root.render(<Harness historyAware={false} />));
    expect(window.history.state).toEqual({ root: true });
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
  });
});
