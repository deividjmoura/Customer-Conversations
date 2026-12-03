/**
 * Testes do compositor em conversas de grupo e lista de transmissão:
 * o envio é habilitado para os três tipos de destino (a autorização real
 * acontece no servidor via RPC send_outbound_target — o painel apenas
 * encaminha o texto da conversa aberta), o cabeçalho mostra o NOME do
 * grupo/lista (nunca o telefone) e, sem callback de envio (modo demo),
 * o compositor permanece como rascunho com motivo explícito.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConversationPanel } from "./conversation-panel";
import type { ConversationSummary, Message, QuickReply } from "@/lib/types";

class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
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
    sender_name: "Participante",
    source: "live",
    sent_at: new Date(Date.UTC(2026, 11, 3, 12, 0, 0)).toISOString(),
    created_at: new Date(Date.UTC(2026, 11, 3, 12, 0, 0)).toISOString(),
    ...overrides,
  };
}

function makeConversation(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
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
    connection_phone: "+5547996162721",
    connection_type: "personal",
    connection_status: "connected",
    message_count: 1,
    last_message_content: null,
    last_message_type: "text",
    tag_ids: [],
    ...overrides,
  };
}

const QUICK_REPLIES: QuickReply[] = [];
const noop = () => undefined;

function baseProps(overrides: Partial<Parameters<typeof ConversationPanel>[0]> = {}) {
  return {
    conversation: makeConversation(),
    messages: [makeMessage("m1")],
    tags: [],
    quickReplies: QUICK_REPLIES,
    loading: false,
    loadingOlder: false,
    hasMore: false,
    error: null,
    mode: "supabase" as const,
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

describe("ConversationPanel — compositor em grupo e lista de transmissão", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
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

  async function renderPanel(
    overrides: Partial<Parameters<typeof ConversationPanel>[0]> = {},
  ) {
    root = createRoot(container);
    await act(async () => {
      root!.render(<ConversationPanel {...baseProps(overrides)} />);
    });
  }

  function sendButton(): HTMLButtonElement {
    const button = container.querySelector('button[aria-label="Enviar mensagem"]');
    expect(button).toBeTruthy();
    return button as HTMLButtonElement;
  }

  function textarea(): HTMLTextAreaElement {
    const el = container.querySelector("textarea");
    expect(el).toBeTruthy();
    return el as HTMLTextAreaElement;
  }

  it("habilita o envio em grupo com o nome do grupo no cabeçalho (nunca telefone)", async () => {
    const onSendMessage = vi.fn(async () => undefined);
    await renderPanel({
      conversation: makeConversation({
        customer_name: "Equipe Vendas",
        customer_phone: "",
        chat_type: "group",
        chat_jid: "120363000000000001@g.us",
        chat_name: "Equipe Vendas",
      }),
      onSendMessage,
    });

    // Cabeçalho: nome real do grupo; o rótulo de tipo aparece no subtítulo.
    expect(container.textContent).toContain("Equipe Vendas");
    expect(container.textContent).toContain("Grupo do WhatsApp");
    // O telefone do cliente não aparece como nome de grupo.
    expect(container.textContent).not.toContain("+5547999999999");

    // Envia o texto digitado pela conversa aberta.
    const field = textarea();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(field, "olá grupo");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      sendButton().click();
    });

    expect(onSendMessage).toHaveBeenCalledWith("olá grupo");
  });

  it("habilita o envio em lista de transmissão com o nome da lista", async () => {
    const onSendMessage = vi.fn(async () => undefined);
    await renderPanel({
      conversation: makeConversation({
        customer_name: "Clientes VIP",
        customer_phone: "",
        chat_type: "broadcast",
        chat_jid: "120363000000000002@broadcast",
        chat_name: "Clientes VIP",
      }),
      onSendMessage,
    });

    expect(container.textContent).toContain("Clientes VIP");
    expect(container.textContent).toContain("Lista de transmissão");
    // O botão variante "Enviar mensagem" só existe quando o compositor tem
    // callback de envio (a variante desabilitada usa o motivo como label).
    expect(container.querySelector('button[aria-label="Enviar mensagem"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="O envio fica disponível quando uma conta WhatsApp estiver conectada"]')).toBe(null);
  });

  it("mantém rascunho desabilitado quando não há callback de envio (demo)", async () => {
    await renderPanel({
      conversation: makeConversation({
        customer_name: "Equipe Vendas",
        customer_phone: "",
        chat_type: "group",
        chat_jid: "120363000000000001@g.us",
      }),
      mode: "demo",
      onSendMessage: undefined,
    });

    const disabled = container.querySelector('button[aria-label*="envio"]');
    expect(disabled).toBeTruthy();
    expect(textarea().getAttribute("aria-label")).toBe("Rascunho de mensagem");
  });
});