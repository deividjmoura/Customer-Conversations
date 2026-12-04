// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionOverview } from "@/lib/types";
import { ConnectionDeleteControl } from "./connection-delete-control";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CONNECTION: ConnectionOverview = {
  id: "203311c6-34d2-49d0-a2f7-b8cd9b22f632",
  seller_id: "seller-1",
  seller_name: "Atendente",
  phone_number: "+5547992209877",
  account_type: "business",
  connection_status: "disconnected",
  auto_connect: false,
  disconnected_at: "2026-12-01T12:00:00.000Z",
  service_connected: false,
  service_registered: true,
  service_pairing_pending: false,
  service_last_close_code: null,
};

const PREFLIGHT = {
  connectionId: CONNECTION.id,
  phoneNumber: CONNECTION.phone_number,
  deletionRequestedAt: null,
  report: { conversations: 2, messages: 12, storage_objects: 3, customers_linked: 2, customers_shared_with_other_connections: 1, blockers: [] },
  blockers: [],
  explanations: [],
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function dispatchInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function dialogButton(label: string) {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((button) =>
    button.textContent?.includes(label),
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Excluir permanentemente", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "clipboard");
    document.body.innerHTML = "";
  });

  async function openPurge(connection = CONNECTION, onDeleted = vi.fn()) {
    act(() => {
      root.render(<ConnectionDeleteControl connection={connection} onDeleted={onDeleted} />);
    });
    act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click());
    const item = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((el) =>
      el.textContent?.includes("permanente"),
    );
    expect(item).toBeTruthy();
    act(() => item?.click());
    await flush();
    return onDeleted;
  }

  it("mostra número, identificação e o que será apagado; exige número completo e segunda confirmação", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) =>
      init?.method === "POST"
        ? json({ ok: true, complete: true, connectionId: CONNECTION.id, layers: {} })
        : json(PREFLIGHT),
    );
    const onDeleted = await openPurge();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Excluir permanentemente");
    expect(document.body.querySelector('[data-testid="purge-connection-id"]')?.textContent).toBe(CONNECTION.id);
    expect(dialog?.textContent).toContain("12 mensagens");
    expect(dialog?.textContent).toContain("3 arquivos de mídia");
    expect(dialog?.textContent).toContain("preservados");

    const continueButton = dialogButton("Continuar");
    expect(continueButton?.disabled).toBe(true);

    const input = document.body.querySelector<HTMLInputElement>('[role="dialog"] input:not([type="checkbox"])')!;
    act(() => dispatchInputValue(input, "+5547992209870"));
    expect(document.body.textContent).toContain("não corresponde");
    expect(dialogButton("Continuar")?.disabled).toBe(true);

    act(() => dispatchInputValue(input, "+55 47 99220-9877"));
    expect(dialogButton("Continuar")?.disabled).toBe(false);
    act(() => dialogButton("Continuar")?.click());

    const finalButton = dialogButton("Excluir permanentemente");
    expect(finalButton?.disabled).toBe(true);
    const checkbox = document.body.querySelector<HTMLInputElement>('[data-testid="purge-acknowledgement"]')!;
    expect(checkbox).toBeTruthy();
    expect(checkbox.className).toContain("h-4");
    expect(checkbox.className).toContain("w-4");
    expect(checkbox.style.appearance).toBe("auto");
    act(() => checkbox.click());
    expect(dialogButton("Excluir permanentemente")?.disabled).toBe(false);

    await act(async () => {
      dialogButton("Excluir permanentemente")?.click();
    });
    await flush();

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(String(post?.[0])).toBe(`/api/whatsapp/connections/${CONNECTION.id}/purge`);
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ expectedPhone: "+55 47 99220-9877", acknowledgeIrreversible: true });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Todas as camadas foram verificadas");
  });

  it("histórico sem origem atribuível bloqueia com explicação e sem campo de confirmação", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({
        ...PREFLIGHT,
        report: { ...PREFLIGHT.report, unattributed_messages: 4, blockers: ["unattributed_history"] },
        blockers: ["unattributed_history"],
        explanations: ["Há mensagens históricas sem origem registrada (origin_connection_id vazio)."],
      }),
    );
    await openPurge();
    expect(document.body.textContent).toContain("A exclusão está bloqueada");
    expect(document.body.textContent).toContain("origin_connection_id");
    expect(document.body.querySelector('[role="dialog"] input')).toBeNull();
    expect(dialogButton("Continuar")?.disabled).toBe(true);
  });

  it("conexão principal: pré-visualização recusada e nenhuma ação disponível", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({ error: "A conexão principal é protegida.", code: "primary_connection_protected" }, 409),
    );
    await openPurge();
    expect(document.body.textContent).toContain("A conexão principal é protegida.");
    expect(dialogButton("Continuar")?.disabled).toBe(true);
  });

  it("falha parcial mostra a camada, não chama onDeleted como sucesso e oferece retry", async () => {
    const onChanged = vi.fn();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) =>
      init?.method === "POST"
        ? json(
            {
              ok: false,
              complete: false,
              state: "deleting",
              retryable: true,
              failedLayer: "storage",
              error: "Falha ao apagar os arquivos de mídia desta conexão no Storage.",
            },
            502,
          )
        : json(PREFLIGHT),
    );
    await openPurge(CONNECTION, onChanged);
    const input = document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    act(() => dispatchInputValue(input, CONNECTION.phone_number));
    act(() => dialogButton("Continuar")?.click());
    act(() => document.body.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!.click());
    await act(async () => {
      dialogButton("Excluir permanentemente")?.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Arquivos de mídia (Storage)");
    expect(document.body.textContent).toContain("É seguro tentar novamente");
    expect(dialogButton("Tentar novamente")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Todas as camadas foram verificadas");
    // onDeleted/onChanged só atualiza a lista (exclusão pendente), nunca fecha como sucesso.
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it("conexão com exclusão pendente oferece retomar e bloqueia a exclusão limitada", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ...PREFLIGHT, deletionRequestedAt: "2026-12-03T10:00:00Z" }));
    act(() => {
      root.render(
        <ConnectionDeleteControl connection={{ ...CONNECTION, deletion_requested_at: "2026-12-03T10:00:00Z" }} onDeleted={vi.fn()} />,
      );
    });
    act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click());
    const items = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Excluir conexão", "Retomar exclusão permanente"]);
    expect(items[0].disabled).toBe(true);
    act(() => items[1].click());
    await flush();
    expect(document.body.textContent).toContain("já foi iniciada e não terminou");
  });
  it("copia o UUID exato da conexão e informa o resultado", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(PREFLIGHT));
    await openPurge();

    act(() => dialogButton("Copiar identificação")?.click());
    await flush();

    expect(writeText).toHaveBeenCalledWith(CONNECTION.id);
    expect(document.body.textContent).toContain("Identificação copiada.");
  });

});
