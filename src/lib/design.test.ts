import { describe, expect, it } from "vitest";
import type { ConversationSummary } from "@/lib/types";
import {
  DEFAULT_FILTERS,
  countActiveFilters,
  filterConversations,
  groupIntoBoard,
  laneForConversation,
  phoneTail,
  prettyPhone,
  previewTextOf,
  summarizeBoard,
} from "./design";

const NOW = new Date("2026-12-02T12:00:00Z").getTime();

function conversation(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: "c1",
    organization_id: "org",
    status: "open",
    unread_count: 0,
    last_message_at: "2026-12-02T11:00:00Z",
    created_at: "2026-11-01T10:00:00Z",
    customer_name: "Ana Souza",
    customer_phone: "+5547996162721",
    customer_avatar: null,
    seller_id: "seller-1",
    seller_name: "Bruno Lima",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+5547996162721",
    connection_type: "business",
    connection_status: "connected",
    message_count: 4,
    last_message_content: "Olá, tudo bem?",
    last_message_type: "text",
    tag_ids: [],
    ...overrides,
  };
}

describe("laneForConversation", () => {
  it("coloca resolvidas e encerradas em Concluídas quando não há mensagens não lidas", () => {
    expect(laneForConversation(conversation({ status: "resolved" }))).toBe("resolved");
    expect(laneForConversation(conversation({ status: "closed" }))).toBe("resolved");
    expect(laneForConversation(conversation({ status: "closed", unread_count: 3 }))).toBe("unread");
  });

  it("prioriza a fila de não lidas", () => {
    expect(laneForConversation(conversation({ unread_count: 2 }))).toBe("unread");
    expect(laneForConversation(conversation({ status: "pending", unread_count: 1 }))).toBe("unread");
  });

  it("separa pendentes de abertas", () => {
    expect(laneForConversation(conversation({ status: "pending" }))).toBe("pending");
    expect(laneForConversation(conversation({ status: "open" }))).toBe("open");
  });
});

describe("filterConversations", () => {
  const list = [
    conversation({ id: "a", customer_name: "Ana Souza", unread_count: 2 }),
    conversation({
      id: "b",
      customer_name: "Pedro Santos",
      customer_phone: "+5511988887777",
      connection_phone: "+5511988887777",
      seller_id: "seller-2",
      last_message_at: "2026-11-20T10:00:00Z",
      tag_ids: ["tag-vip", "tag-priority"],
      last_message_type: "document",
      last_message_content: null,
    }),
    conversation({
      id: "c",
      customer_name: "Maria Lima",
      customer_phone: "+5521977776666",
      connection_phone: "+5521977776666",
      last_message_at: null,
    }),
  ];

  it("não filtra nada por padrão", () => {
    expect(filterConversations(list, DEFAULT_FILTERS, NOW)).toHaveLength(3);
  });

  it("pesquisa por nome, telefone e conteúdo", () => {
    expect(filterConversations(list, { ...DEFAULT_FILTERS, search: "pedro" }, NOW)).toHaveLength(1);
    expect(filterConversations(list, { ...DEFAULT_FILTERS, search: "96162721" }, NOW)).toHaveLength(1);
    expect(filterConversations(list, { ...DEFAULT_FILTERS, search: "tudo bem" }, NOW)).toHaveLength(2);
  });

  it("filtra por vendedor, etiqueta e janela de data", () => {
    expect(
      filterConversations(list, { ...DEFAULT_FILTERS, sellerId: "seller-2" }, NOW).map((c) => c.id),
    ).toEqual(["b"]);
    expect(
      filterConversations(list, { ...DEFAULT_FILTERS, tagId: "tag-vip" }, NOW).map((c) => c.id),
    ).toEqual(["b"]);
    expect(
      filterConversations(list, { ...DEFAULT_FILTERS, tagId: "tag-priority" }, NOW).map((c) => c.id),
    ).toEqual(["b"]);
    expect(
      filterConversations(list, { ...DEFAULT_FILTERS, tagId: "missing-tag" }, NOW),
    ).toEqual([]);
    expect(
      filterConversations(list, { ...DEFAULT_FILTERS, date: "today" }, NOW).map((c) => c.id),
    ).toEqual(["a"]);
    expect(filterConversations(list, { ...DEFAULT_FILTERS, date: "month" }, NOW)).toHaveLength(2);
  });

  it("conta filtros ativos", () => {
    expect(countActiveFilters(DEFAULT_FILTERS)).toBe(0);
    expect(
      countActiveFilters({
        search: "ana",
        sellerId: "seller-1",
        connectionPhone: "all",
        date: "week",
        tagId: "t",
      }),
    ).toBe(4);
    // Filtro por número WhatsApp (integração de produção) também conta.
    expect(
      countActiveFilters({
        search: "",
        sellerId: "all",
        connectionPhone: "+5547996162721",
        date: "all",
        tagId: null,
      }),
    ).toBe(1);
  });
});

describe("groupIntoBoard", () => {
  it("distribui cada conversa em uma única coluna, ordenada por atividade", () => {
    const groups = groupIntoBoard(
      [
        conversation({ id: "old", last_message_at: "2026-11-01T10:00:00Z" }),
        conversation({ id: "new", last_message_at: "2026-12-02T11:30:00Z" }),
        conversation({ id: "unread", unread_count: 4 }),
        conversation({ id: "pending", status: "pending" }),
        conversation({ id: "done", status: "resolved" }),
      ],
      DEFAULT_FILTERS,
      NOW,
    );

    expect(groups.map((group) => group.lane.id)).toEqual(["unread", "open", "pending", "resolved"]);
    expect(groups[0].conversations.map((c) => c.id)).toEqual(["unread"]);
    expect(groups[1].conversations.map((c) => c.id)).toEqual(["new", "old"]);
    expect(groups[2].conversations.map((c) => c.id)).toEqual(["pending"]);
    expect(groups[3].conversations.map((c) => c.id)).toEqual(["done"]);
  });

  it("sempre devolve as quatro colunas, mesmo vazias", () => {
    const groups = groupIntoBoard([], DEFAULT_FILTERS, NOW);
    expect(groups).toHaveLength(4);
    expect(groups.every((group) => group.conversations.length === 0)).toBe(true);
  });
});

describe("summarizeBoard", () => {
  it("agrega não lidas, resolvidas e conexões com erro", () => {
    const summary = summarizeBoard([
      conversation({ unread_count: 2 }),
      conversation({ id: "b", unread_count: 1, connection_status: "error", connection_phone: "+5511999" }),
      conversation({ id: "c", status: "resolved" }),
      conversation({ id: "d", connection_status: "error", connection_phone: "+5511999" }),
    ]);
    expect(summary.total).toBe(4);
    expect(summary.unreadConversations).toBe(2);
    expect(summary.unreadMessages).toBe(3);
    expect(summary.resolved).toBe(1);
    expect(summary.errorConnections).toBe(1);
  });
});

describe("previewTextOf", () => {
  it("traduz mídia e cobre ausência de mensagem", () => {
    expect(previewTextOf(conversation({ last_message_type: "audio" }))).toBe("Áudio");
    expect(previewTextOf(conversation({ last_message_type: "image" }))).toBe("Imagem");
    expect(previewTextOf(conversation({ last_message_content: null }))).toBe("Sem mensagens");
    expect(previewTextOf(conversation({ last_message_content: "  oi  " }))).toBe("oi");
  });
});

describe("telefones", () => {
  it("extrai os últimos dígitos para o selo do cartão", () => {
    expect(phoneTail("+55 47 99616-2721")).toBe("2721");
    expect(phoneTail("")).toBe("");
  });

  it("formata números brasileiros e preserva desconhecidos", () => {
    expect(prettyPhone("+5547996162721")).toBe("+55 47 99616-2721");
    expect(prettyPhone("+554796162721")).toBe("+55 47 9616-2721");
    expect(prettyPhone("+15551234567")).toBe("+15551234567");
  });
});
