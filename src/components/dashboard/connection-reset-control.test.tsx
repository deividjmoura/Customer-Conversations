// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionOverview } from "@/lib/types";
import { ConnectionResetControl } from "./connection-reset-control";
import { ConnectionDeleteControl } from "./connection-delete-control";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE_CONNECTION: ConnectionOverview = {
  id: "203311c6-34d2-49d0-a2f7-b8cd9b22f632",
  seller_id: "seller-1",
  seller_name: "Atendente",
  phone_number: "+5547992209877",
  account_type: "business",
  connection_status: "disconnected",
  auto_connect: true,
  disconnected_at: "2026-12-01T12:00:00.000Z",
  service_connected: false,
  service_registered: true,
  service_pairing_pending: false,
  service_last_close_code: null,
};

function dispatchInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("ConnectionResetControl e ConnectionDeleteControl", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("bloqueia redefinição enquanto a sessão estiver conectada", () => {
    const root = createRoot(container);
    act(() => {
      root.render(
        <ConnectionResetControl
          connection={{ ...BASE_CONNECTION, connection_status: "connected", service_connected: true }}
          onReset={() => undefined}
        />,
      );
    });

    const trigger = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Desconecte para redefinir"),
    );
    expect(trigger).toBeTruthy();
    expect(trigger?.disabled).toBe(true);

    act(() => root.unmount());
  });

  it("exibe erro HTTP na falha da redefinição (500), mantém modal aberto e não chama onReset", async () => {
    const onReset = vi.fn();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Não foi possível reiniciar o estado de autenticação.",
          code: "auth_reset_failed",
        }),
        { status: 500, headers: { "content-type": "application/json" } },
      ),
    );

    const root = createRoot(container);
    act(() => {
      root.render(<ConnectionResetControl connection={BASE_CONNECTION} onReset={onReset} />);
    });

    const openButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Redefinir sessão"),
    );
    expect(openButton).toBeTruthy();

    act(() => {
      openButton?.click();
    });

    const input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Confirme o telefone exato para redefinir a sessão"]',
    );
    expect(input).toBeTruthy();

    const confirmButton = () =>
      Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((btn) =>
        btn.textContent?.includes("Confirmar redefinição"),
      ) as HTMLButtonElement | undefined;

    // Antes de digitar o telefone exato, o botão de confirmação permanece desabilitado.
    expect(confirmButton()?.disabled).toBe(true);

    act(() => {
      dispatchInputValue(input!, BASE_CONNECTION.phone_number);
    });
    expect(confirmButton()?.disabled).toBe(false);

    await act(async () => {
      confirmButton()?.click();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/whatsapp/connections/${BASE_CONNECTION.id}/reset`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }),
    );
    expect(onReset).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain(
      "Não foi possível reiniciar o estado de autenticação.",
    );

    act(() => root.unmount());
  });

  it("trata falha de rede na redefinição sem fechar o modal nem confirmar sucesso", async () => {
    const onReset = vi.fn();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const root = createRoot(container);
    act(() => {
      root.render(<ConnectionResetControl connection={BASE_CONNECTION} onReset={onReset} />);
    });

    act(() => {
      container.querySelector("button")?.click();
    });

    const input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Confirme o telefone exato para redefinir a sessão"]',
    );
    act(() => {
      dispatchInputValue(input!, BASE_CONNECTION.phone_number);
    });

    const confirmButton = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
      (btn) => btn.textContent?.includes("Confirmar redefinição"),
    ) as HTMLButtonElement | undefined;

    await act(async () => {
      confirmButton?.click();
    });

    expect(onReset).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Failed to fetch");

    act(() => root.unmount());
  });

  it("conclui a redefinição confirmada quando o servidor responde 202 e aciona onReset", async () => {
    const onReset = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );

    const root = createRoot(container);
    act(() => {
      root.render(<ConnectionResetControl connection={BASE_CONNECTION} onReset={onReset} />);
    });

    act(() => {
      container.querySelector("button")?.click();
    });

    const input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Confirme o telefone exato para redefinir a sessão"]',
    );
    act(() => {
      dispatchInputValue(input!, BASE_CONNECTION.phone_number);
    });

    const confirmButton = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
      (btn) => btn.textContent?.includes("Confirmar redefinição"),
    ) as HTMLButtonElement | undefined;

    await act(async () => {
      confirmButton?.click();
    });

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    act(() => root.unmount());
  });

  it("não expõe redefinição duplicada sem confirmação no menu de exclusão e trata erro HTTP ao excluir", async () => {
    const onDeleted = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ error: "Não é possível excluir conexão com credenciais salvas." }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );

    const root = createRoot(container);
    act(() => {
      root.render(<ConnectionDeleteControl connection={BASE_CONNECTION} onDeleted={onDeleted} />);
    });

    const menuButton = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(menuButton).toBeTruthy();

    act(() => {
      menuButton?.click();
    });

    const menuItems = Array.from(document.body.querySelectorAll('[role="menuitem"]'));
    expect(menuItems.map((item) => item.textContent?.trim())).toEqual(["Excluir conexão"]);
    expect(document.body.textContent).not.toContain("Redefinir sessão");

    act(() => {
      (menuItems[0] as HTMLButtonElement)?.click();
    });

    const input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Confirme o telefone exato"]',
    );
    expect(input).toBeTruthy();

    act(() => {
      dispatchInputValue(input!, BASE_CONNECTION.phone_number);
    });

    const deleteConfirmButton = Array.from(
      document.body.querySelectorAll('[role="dialog"] button'),
    ).find((btn) => btn.textContent?.includes("Excluir conexão")) as HTMLButtonElement | undefined;

    await act(async () => {
      deleteConfirmButton?.click();
    });

    expect(onDeleted).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Não é possível excluir conexão com credenciais salvas.",
    );

    act(() => root.unmount());
  });
});
