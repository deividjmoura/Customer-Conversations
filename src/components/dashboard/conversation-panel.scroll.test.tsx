/**
 * Testes de comportamento de rolagem do painel de conversas (C1/C2/C3 da
 * auditoria). Ambiente jsdom: o ResizeObserver não existe nele, então é
 * mockado — o teste dispara o callback exatamente como o browser faria ao
 * montar/redimensionar mídia. `scrollHeight`/`clientHeight` são stubados por
 * elemento porque o jsdom não calcula layout.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConversationPanel } from "./conversation-panel";
import type { ConversationSummary, Message, QuickReply } from "@/lib/types";

type ROCallback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  callback: ROCallback;
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();

  constructor(callback: ROCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  fire(height: number) {
    this.callback(
      [{ contentRect: { height } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
}

const CONVERSATION_ID = "conv-1";
const ORG = "org-1";

function makeMessage(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    organization_id: ORG,
    conversation_id: CONVERSATION_ID,
    external_message_id: `ext-${id}`,
    direction: "inbound",
    message_type: "text",
    content: `mensagem ${id}`,
    media_url: null,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    media_download_status: null,
    media_is_gif: false,
    status: null,
    sender_name: "Cliente",
    source: "live",
    sent_at: new Date(Date.UTC(2026, 11, 2, 12, 0, 0)).toISOString(),
    created_at: new Date(Date.UTC(2026, 11, 2, 12, 0, 0)).toISOString(),
    ...overrides,
  };
}

function makeConversation(): ConversationSummary {
  return {
    id: CONVERSATION_ID,
    organization_id: ORG,
    status: "open",
    unread_count: 0,
    last_message_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    customer_name: "Cliente Teste",
    customer_phone: "+5547999999999",
    customer_avatar: null,
    seller_id: "seller-1",
    seller_name: "Vendedor",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+5547996162721",
    connection_type: "personal",
    connection_status: "connected",
    message_count: 3,
    last_message_content: null,
    last_message_type: "text",
    tag_ids: [],
  };
}

const QUICK_REPLIES: QuickReply[] = [
  {
    id: "qr-1",
    organization_id: ORG,
    shortcut: "/ola",
    content: "Olá! Como posso ajudar?",
    created_by: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const noop = () => undefined;

function baseProps(messages: Message[], overrides: Partial<Parameters<typeof ConversationPanel>[0]> = {}) {
  return {
    conversation: makeConversation(),
    messages,
    tags: [],
    quickReplies: QUICK_REPLIES,
    loading: false,
    loadingOlder: false,
    hasMore: false,
    error: null,
    mode: "demo" as const,
    infoOpen: false,
    onBack: noop,
    onClose: noop,
    onMinimize: noop,
    onToggleInfo: noop,
    onLoadOlder: noop,
    onRetry: noop,
    onSendMessage: undefined,
    ...overrides,
  };
}

describe("ConversationPanel — reancoragem por ResizeObserver (C1/C3)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let scrollEl: HTMLElement;
  let scrollHeightValue: number;
  let scrollTopWrites: number[];

  beforeEach(() => {
    MockResizeObserver.instances = [];
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderPanel(messages: Message[], overrides: Partial<Parameters<typeof ConversationPanel>[0]> = {}) {
    root = createRoot(container);
    await act(async () => {
      root!.render(<ConversationPanel {...baseProps(messages, overrides)} />);
    });
    scrollEl = container.querySelector('[data-testid="conversation-scroll"]') as HTMLElement;
    expect(scrollEl).toBeTruthy();
    scrollTopWrites = [];
    scrollHeightValue = 1200;
    Object.defineProperty(scrollEl, "scrollHeight", {
      configurable: true,
      get: () => scrollHeightValue,
    });
    Object.defineProperty(scrollEl, "scrollTop", {
      configurable: true,
      get: () => scrollTopWrites[scrollTopWrites.length - 1] ?? 0,
      set: (value: number) => scrollTopWrites.push(value),
    });
    // jsdom não aplica clamp de scrollTop (browser limita a
    // scrollHeight - clientHeight); clientHeight 0 mantém a matemática
    // dos testes determinística.
    Object.defineProperty(scrollEl, "clientHeight", {
      configurable: true,
      get: () => 0,
    });
    scrollEl.scrollTo = vi.fn();
    return scrollEl;
  }

  function observer(): MockResizeObserver {
    expect(MockResizeObserver.instances.length).toBeGreaterThan(0);
    return MockResizeObserver.instances[MockResizeObserver.instances.length - 1];
  }

  function scrollAway(top: number) {
    scrollEl.scrollTop = top;
    act(() => {
      scrollEl.dispatchEvent(new Event("scroll"));
    });
  }

  it("reancora ao fundo quando a mídia cresce o conteúdo com o usuário no fim", async () => {
    await renderPanel([makeMessage("m1"), makeMessage("m2")]);
    // A primeira medição é ignorada (evita disputar com o posicionamento por IDs).
    observer().fire(1200);
    // A imagem montou e o conteúdo cresceu: reancora sem animação.
    scrollHeightValue = 1600;
    act(() => observer().fire(1600));
    expect(scrollTopWrites).toEqual([1600]);
  });

  it("reancora repetidamente até a mídia estabilizar (crescimentos em sequência)", async () => {
    await renderPanel([makeMessage("m1")]);
    observer().fire(1200);
    scrollHeightValue = 1500;
    act(() => observer().fire(1500));
    scrollHeightValue = 1800;
    act(() => observer().fire(1800));
    expect(scrollTopWrites).toEqual([1500, 1800]);
    expect(scrollEl.scrollTop).toBe(1800);
  });

  it("não rouba a posição de leitura quando o usuário está longe do fim", async () => {
    await renderPanel([makeMessage("m1"), makeMessage("m2")]);
    observer().fire(1200);
    scrollAway(500);
    scrollHeightValue = 2100;
    act(() => observer().fire(2100));
    expect(scrollTopWrites).toEqual([500]);
  });

  it("crescimento de mídia sem mensagem nova não exibe a pill de novas mensagens", async () => {
    await renderPanel([makeMessage("m1"), makeMessage("m2")]);
    observer().fire(1200);
    scrollHeightValue = 1600;
    act(() => observer().fire(1600));
    expect(container.textContent).not.toContain("Novas mensagens");
  });

  it("mensagem nova com usuário fora do fundo exibe a pill", async () => {
    await renderPanel([makeMessage("m1")]);
    observer().fire(1200);
    scrollAway(600);
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps([makeMessage("m1"), makeMessage("m2-nova")])}
        />
      );
    });
    expect(container.textContent).toContain("Novas mensagens");
  });

  it("usuário no fim acompanha mensagem nova automaticamente (sem pill)", async () => {
    await renderPanel([makeMessage("m1")]);
    observer().fire(1200);
    scrollHeightValue = 2000;
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps([makeMessage("m1"), makeMessage("m2-nova")])}
        />
      );
    });
    expect(container.textContent).not.toContain("Novas mensagens");
    const followCall = (scrollEl.scrollTo as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(followCall?.top).toBe(2000);
  });

  it("fica em pausa durante loadingOlder sem interferir na compensação da paginação", async () => {
    // Fluxo real de paginação: conversa abre com o histórico, o usuário
    // rola para cima e pede uma página mais antiga.
    await renderPanel([makeMessage("m1")], { hasMore: true });
    observer().fire(1200);
    scrollAway(400);

    scrollHeightValue = 1800;
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps([makeMessage("m0-antiga"), makeMessage("m1")], { hasMore: true, loadingOlder: true })}
        />
      );
    });
    // Mídia cresceu durante a paginação: observer pausado, nada escreve.
    act(() => observer().fire(1800));
    expect(scrollTopWrites).toEqual([400]);

    // Paginação conclui com as mensagens antigas anexadas no topo: a
    // compensação do #37 reposiciona pela variação de altura e o observer
    // continua silencioso (usuário não está no fim).
    scrollHeightValue = 2400;
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps([makeMessage("m0-antiga"), makeMessage("m1")], { hasMore: true, loadingOlder: false })}
        />
      );
    });
    expect(scrollTopWrites).toEqual([400, 1000]); // 400 + (2400 - 1800)
    observer().fire(2400);
    expect(scrollTopWrites).toEqual([400, 1000]);
  });

  it("alturas repetidas não disparam reancoragem (sem loop)", async () => {
    await renderPanel([makeMessage("m1")]);
    observer().fire(1200);
    scrollHeightValue = 1600;
    act(() => observer().fire(1600));
    act(() => observer().fire(1600));
    act(() => observer().fire(1600));
    expect(scrollTopWrites).toEqual([1600]);
  });

  it("trocar de conversa reposiciona no fim antes da pintura (comportamento do #37 preservado)", async () => {
    await renderPanel([makeMessage("m1")]);
    observer().fire(1200);
    const other = { ...makeConversation(), id: "conv-2" };
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps([makeMessage("m1"), makeMessage("m2")], { conversation: other })}
        />
      );
    });
    // O posicionamento inicial por IDs continua: scrollTop = scrollHeight.
    expect(scrollTopWrites).toEqual([1200]);
  });
});

describe("MessageComposer — foco com preventScroll (C2)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let focusSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    container = document.createElement("div");
    document.body.appendChild(container);
    focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
    focusSpy.mockRestore();
  });

  async function renderComposer() {
    root = createRoot(container);
    const messages = [makeMessage("m1")];
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps(messages, { mode: "supabase", onSendMessage: async () => undefined })}
        />
      );
    });
  }

  it("digitar '/' no campo abre as respostas rápidas sem um botão dedicado", async () => {
    await renderComposer();
    focusSpy.mockClear();
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    expect(container.querySelector('button[aria-label="Inserir resposta rápida"]')).toBeNull();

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
    expect(focusSpy).not.toHaveBeenCalled();
  });

  it("selecionar resposta rápida digitada com '/' mantém foco com preventScroll", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      valueSetter?.call(textarea, "/");
      textarea.setSelectionRange(1, 1);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    focusSpy.mockClear();
    const option = container.querySelector('[role="option"]') as HTMLElement | null;
    expect(option).toBeTruthy();
    // A seleção por mousedown mantém o foco do teclado no campo de mensagem.
    await act(async () => {
      option!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("selecionar resposta rápida por click puro (cursor virtual de AT) também insere a sugestão", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      valueSetter?.call(textarea, "/");
      textarea.setSelectionRange(1, 1);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const option = container.querySelector('[role="option"]') as HTMLElement | null;
    expect(option).toBeTruthy();
    // Sem mousedown: leitores de tela emulam apenas o click.
    await act(async () => {
      option!.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(
      (container.querySelector("textarea") as HTMLTextAreaElement).value.includes("Olá! Como posso ajudar?"),
    ).toBe(true);
  });

  it("renderiza selo 'Encaminhada', aciona encaminhamento em mensagens prontas e bloqueia anexos em grupos", async () => {
    const onForward = vi.fn();
    root = createRoot(container);
    const messages = [
      makeMessage("m-fwd", {
        content: "Aviso repassado",
        is_forwarded: true,
      }),
      makeMessage("m-pending-doc", {
        message_type: "document",
        media_filename: "contrato.pdf",
        media_download_status: "pending",
      }),
    ];
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps(messages, {
            mode: "supabase",
            onSendMessage: async () => undefined,
            onSendMedia: async () => null,
            onForwardMessage: onForward,
          })}
        />,
      );
    });

    expect(container.textContent).toContain("Encaminhada");
    const forwardButtons = Array.from(
      container.querySelectorAll('button[aria-label="Encaminhar mensagem"]'),
    ) as HTMLButtonElement[];
    expect(forwardButtons.length).toBe(2);
    expect(forwardButtons[0].disabled).toBe(false);
    expect(forwardButtons[1].disabled).toBe(true);

    await act(async () => {
      forwardButtons[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onForward).toHaveBeenCalledWith(messages[0]);

    // Em conversa de grupo, os botões de envio de mídia/áudio não são expostos
    await act(async () => {
      root!.render(
        <ConversationPanel
          {...baseProps(messages, {
            mode: "supabase",
            conversation: { ...makeConversation(), chat_type: "group" },
            onSendMessage: async () => undefined,
            onSendMedia: async () => null,
          })}
        />,
      );
    });
    expect(container.querySelector('button[aria-label="Anexar arquivo"]')).toBeNull();
  });
});

