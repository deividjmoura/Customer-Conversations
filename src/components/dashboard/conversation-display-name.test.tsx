import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import type { ConversationSummary } from "@/lib/types";
import { conversationDisplayName } from "./display-name";
import { ConversationCard } from "./conversation-card";
import { ConversationDock } from "./conversation-dock";

const BASE = {
  id: "conv-1",
  organization_id: "org-1",
  status: "open",
  created_at: "2026-12-02T09:00:00Z",
  customer_name: "",
  customer_phone: "5547996162721",
  customer_avatar: null,
  chat_type: "direct" as const,
  chat_name: null,
  seller_id: "seller-1",
  seller_name: "Ana",
  seller_avatar: null,
  whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
  connection_phone: "5547996160000",
  connection_type: "business" as const,
  connection_status: "connected" as const,
  message_count: 3,
  last_message_at: "2026-12-02T10:00:00Z",
  last_message_content: "Olá!",
  last_message_type: "text" as const,
  unread_count: 0,
  tag_ids: [],
} satisfies ConversationSummary;

describe("conversationDisplayName (fallback de nome vazio, contrato #88)", () => {
  it("usa customer_name quando presente", () => {
    expect(conversationDisplayName({ ...BASE, customer_name: "Marina Costa" })).toBe("Marina Costa");
  });

  it("expõe o helper só com os campos de identidade usados", () => {
    expect(
      conversationDisplayName({
        customer_name: "",
        chat_name: null,
        customer_phone: "5547996162721",
        chat_type: "direct",
      }),
    ).toBe("+55 47 99616-2721");
  });

  it("recupera o nome real do contato quando o nome persistido é um placeholder genérico", () => {
    expect(conversationDisplayName({ ...BASE, customer_name: "Conversa WhatsApp", chat_name: "Marina Costa" })).toBe("Marina Costa");
    expect(conversationDisplayName({ ...BASE, customer_name: "Contato sem nome", customer_phone: "5547996162721" })).toBe("+55 47 99616-2721");
  });

  it("ignora nomes em branco/só espaços e usa chat_name", () => {
    expect(conversationDisplayName({ ...BASE, customer_name: "   ", chat_name: "Equipe Vendas" })).toBe(
      "Equipe Vendas",
    );
  });

  it("cai para o telefone formatado do CONTATO (não da conexão)", () => {
    expect(conversationDisplayName({ ...BASE, customer_phone: "5547996162721", customer_name: "", chat_name: null })).toBe(
      "+55 47 99616-2721",
    );
  });

  it("usa rótulo por tipo de chat quando não há nome nem telefone", () => {
    expect(
      conversationDisplayName({ ...BASE, customer_phone: "", chat_type: "group" }),
    ).toBe("Grupo sem nome");
    expect(
      conversationDisplayName({ ...BASE, customer_phone: "", chat_type: "broadcast" }),
    ).toBe("Transmissão sem nome");
    expect(
      conversationDisplayName({ ...BASE, customer_phone: "", chat_type: undefined }),
    ).toBe("Contato sem nome");
  });
});

describe("Fallback visível de nome vazio na UI", () => {
  it("cartão do quadro exibe o fallback e rotula ARIA sem string vazia", () => {
    const html = renderToString(
      <ConversationCard
        conversation={{ ...BASE, customer_phone: "", chat_type: "direct" }}
        tags={[]}
        selected={false}
        onSelect={() => undefined}
        onOpenInfo={() => undefined}
      />,
    );
    expect(html).toContain("Contato sem nome");
    expect(html).toContain('aria-label="Conversa com Contato sem nome"');
    expect(html).toContain('aria-label="Abrir informações de Contato sem nome"');
    expect(html).not.toContain('aria-label="Conversa com "');
  });

  it("dock de conversas usa o fallback na aba, no rótulo de fechar e no menu +N", () => {
    const second = { ...BASE, id: "conv-2", customer_phone: "", chat_type: "group" as const };
    const html = renderToString(
      <ConversationDock
        openConversations={[{ ...BASE, customer_phone: "", chat_type: "direct" as const }, second]}
        activeId="conv-1"
        secondarySplitId={null}
        splitMode={false}
        canSplit={false}
        onSelectBoard={() => undefined}
        onSelectConversation={() => undefined}
        onCloseConversation={() => undefined}
        onToggleSplit={() => undefined}
      />,
    );
    expect(html).toContain("Contato sem nome");
    expect(html).toContain("Grupo sem nome");
    // Nenhum rótulo pode terminar em "com " (nome vazio).
    expect(html).not.toContain('aria-label="Fechar conversa com "');
    expect(html).not.toContain('aria-label="Conversa com "');
  });
});
