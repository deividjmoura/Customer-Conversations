// @vitest-environment jsdom
import { act, useRef, useState } from "react";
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
  
  it("mantém o diálogo de pareamento aberto ao trocar a partir de Gerenciar conexões", async () => {
    function PairingTransitionHarness() {
      const [connectionsOpen, setConnectionsOpen] = useState(true);
      const [pairingOpen, setPairingOpen] = useState(false);
      const skipHistoryBackOnCloseRef = useRef(false);
      return (
        <>
          <Dialog
            open={connectionsOpen}
            onClose={() => setConnectionsOpen(false)}
            skipHistoryBackOnCloseRef={skipHistoryBackOnCloseRef}
            title="Conexões WhatsApp"
          >
            <button
              type="button"
              onClick={() => {
                skipHistoryBackOnCloseRef.current = true;
                setConnectionsOpen(false);
                setPairingOpen(true);
              }}
            >
              Nova conexão
            </button>
          </Dialog>
          <Dialog
            open={pairingOpen}
            onClose={() => setPairingOpen(false)}
            title="Conectar WhatsApp"
          >
            Código de pareamento
          </Dialog>
        </>
      );
    }

    await act(async () => root.render(<PairingTransitionHarness />));
    const trigger = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Nova conexão"));
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.textContent).toContain("Conectar WhatsApp");
    expect(document.body.textContent).toContain("Código de pareamento");
    expect(window.history.state.__ccDialogHistoryId).toBeTruthy();
  });

  it("mantém o diálogo de conexões aberto e limpa a entrada do modal pai na transição", async () => {
    function TransitionHarness() {
      const [settingsOpen, setSettingsOpen] = useState(true);
      const [connectionsOpen, setConnectionsOpen] = useState(false);
      const skipHistoryBackOnCloseRef = useRef(false);
      return (
        <>
          <Dialog
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            skipHistoryBackOnCloseRef={skipHistoryBackOnCloseRef}
            title="Configurações"
          >
            <button
              type="button"
              onClick={() => {
                skipHistoryBackOnCloseRef.current = true;
                setSettingsOpen(false);
                setConnectionsOpen(true);
              }}
            >
              Gerenciar conexões
            </button>
          </Dialog>
          <Dialog
            open={connectionsOpen}
            onClose={() => setConnectionsOpen(false)}
            title="Conexões WhatsApp"
          >
            Opções das conexões
          </Dialog>
        </>
      );
    }

    await act(async () => root.render(<TransitionHarness />));
    const trigger = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Gerenciar conexões"));
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.textContent).toContain("Conexões WhatsApp");
    expect(document.body.textContent).toContain("Opções das conexões");
    expect(window.history.state.__ccDialogHistoryId).toBeTruthy();
  });

});