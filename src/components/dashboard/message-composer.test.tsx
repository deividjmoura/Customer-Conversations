// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MessageComposer } from "./message-composer";

describe("MessageComposer (anexos e mensagens de voz)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:preview-url"),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
  });

  it("anexa PDF válido, reutiliza a mesma requestId em retry após falha e limpa ao concluir", async () => {
    const onSendMedia = vi
      .fn()
      .mockRejectedValueOnce(new Error("Falha temporária de rede"))
      .mockResolvedValueOnce(null);

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
          onSendMedia={onSendMedia}
        />,
      );
    });

    const input = container.querySelector(
      '[data-testid="composer-file-input"]',
    ) as HTMLInputElement;
    expect(input).toBeTruthy();

    const pdf = new File(["%PDF-1.7\nproposta"], "proposta.pdf", { type: "application/pdf" });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [pdf], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.textContent).toContain("proposta.pdf");

    const sendButton = container.querySelector('button[aria-label="Enviar anexo"]') as HTMLButtonElement;
    expect(sendButton).toBeTruthy();

    // Primeira tentativa falha -> mantém o arquivo e a requestId
    await act(async () => {
      sendButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("Falha temporária de rede");
    expect(onSendMedia).toHaveBeenCalledTimes(1);
    const firstRequestId = onSendMedia.mock.calls[0][3] as string;
    expect(firstRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    // Segunda tentativa usa a MESMA requestId idempotente e limpa após aceite
    await act(async () => {
      sendButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSendMedia).toHaveBeenCalledTimes(2);
    expect(onSendMedia.mock.calls[1][3]).toBe(firstRequestId);
    expect(container.textContent).not.toContain("proposta.pdf");
  });

  it("rejeita formato perigoso (HTML) no cliente antes do upload", async () => {
    const onSendMedia = vi.fn();
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
          onSendMedia={onSendMedia}
        />,
      );
    });

    const input = container.querySelector(
      '[data-testid="composer-file-input"]',
    ) as HTMLInputElement;
    const htmlFile = new File(["<script>alert(1)</script>"], "evil.html", { type: "text/html" });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [htmlFile], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.textContent).toContain("Este formato de arquivo não é suportado.");
    expect(container.textContent).not.toContain("evil.html");
    expect(onSendMedia).not.toHaveBeenCalled();
  });

  it("permite gravar, descartar, gravar novamente com prévia e enviar áudio como ptt", async () => {
    const stopTrack = vi.fn();
    let activeRecorder: {
      state: string;
      mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null;
      onstop: (() => void) | null;
      start: () => void;
      stop: () => void;
    } | null = null;

    class FakeMediaRecorder {
      static isTypeSupported(mime: string) {
        return mime === "audio/ogg;codecs=opus";
      }
      state = "inactive";
      mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown, opts: { mimeType: string }) {
        this.mimeType = opts.mimeType;
        activeRecorder = this;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["OggS-audio"], { type: this.mimeType }) });
        this.onstop?.();
      }
    }

    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
      configurable: true,
    });

    const onSendMedia = vi.fn().mockResolvedValue(null);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
          onSendMedia={onSendMedia}
        />,
      );
    });

    // Inicia e descarta a primeira gravação
    const recordBtn = container.querySelector('button[aria-label="Gravar áudio"]') as HTMLButtonElement;
    await act(async () => {
      recordBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("Gravando áudio");

    const discardBtn = container.querySelector(
      'button[aria-label="Descartar gravação"]',
    ) as HTMLButtonElement;
    await act(async () => {
      discardBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector("audio")).toBeNull();
    expect(activeRecorder).toBeTruthy();

    // Nova gravação -> conclui -> exibe prévia <audio> -> envia com ptt=true
    const recordAgain = container.querySelector('button[aria-label="Gravar áudio"]') as HTMLButtonElement;
    await act(async () => {
      recordAgain.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const finishBtn = container.querySelector(
      'button[aria-label="Concluir gravação para ouvir prévia"]',
    ) as HTMLButtonElement;
    await act(async () => {
      finishBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector("audio")).toBeTruthy();
    const sendAudioBtn = container.querySelector('button[aria-label="Enviar anexo"]') as HTMLButtonElement;
    await act(async () => {
      sendAudioBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onSendMedia).toHaveBeenCalledTimes(1);
    expect(onSendMedia.mock.calls[0][2]).toBe(true); // ptt = true
    expect(stopTrack).toHaveBeenCalled();
  });

  it("usa o placeholder curto e não mostra botão dedicado de respostas rápidas", async () => {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[]}
          onSendMessage={async () => undefined}
        />,
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe("Sua mensagem...");
    expect(container.querySelector('button[aria-label="Inserir resposta rápida"]')).toBeNull();
  });

  it("abre respostas rápidas somente quando a barra é digitada no campo", async () => {
    const quickReply = {
      id: "reply-1",
      organization_id: "org-1",
      shortcut: "ola",
      content: "Olá! Como posso ajudar?",
      created_by: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MessageComposer
          quickReplies={[quickReply]}
          onSendMessage={async () => undefined}
        />,
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(container.querySelector('[role="listbox"]')).toBeNull();

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      valueSetter?.call(textarea, "/");
      textarea.setSelectionRange(1, 1);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(container.querySelector('[role="listbox"]')).toBeTruthy();
    expect(container.textContent).toContain("Olá! Como posso ajudar?");
    expect(container.querySelector('button[aria-label="Inserir resposta rápida"]')).toBeNull();
  });
});
