import { describe, expect, it } from "vitest";
import type { ConversationSummary } from "@/lib/types";
import {
  countConversationsByTag,
  filterConversationsByTag,
  tagColorClass,
  toggleConversationTag,
  validateTagName,
} from "./tags";

function conversation(id: string, tagIds: string[]): ConversationSummary {
  return {
    id,
    organization_id: "org-1",
    status: "open",
    unread_count: 0,
    last_message_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    customer_name: "Cliente",
    customer_phone: "+5547999999999",
    customer_avatar: null,
    seller_id: "seller-1",
    seller_name: "Vendedor",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+5547996162721",
    connection_type: "business",
    connection_status: "connected",
    message_count: 1,
    last_message_content: "oi",
    last_message_type: "text",
    tag_ids: tagIds,
  };
}

describe("etiquetas", () => {
  const conversations = [
    conversation("c1", ["tag-vip"]),
    conversation("c2", ["tag-vip", "tag-orcamento"]),
    conversation("c3", []),
  ];

  it("filtra conversas por etiqueta", () => {
    expect(filterConversationsByTag(conversations, "tag-vip").map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(filterConversationsByTag(conversations, "tag-orcamento").map((c) => c.id)).toEqual(["c2"]);
    expect(filterConversationsByTag(conversations, null)).toHaveLength(3);
  });

  it("conta conversas por etiqueta", () => {
    expect(countConversationsByTag(conversations, ["tag-vip", "tag-orcamento"])).toEqual({
      "tag-vip": 2,
      "tag-orcamento": 1,
    });
  });

  it("aplica e remove etiqueta sem duplicar", () => {
    const attached = toggleConversationTag(conversations, "c3", "tag-vip", true);
    expect(attached.find((c) => c.id === "c3")?.tag_ids).toEqual(["tag-vip"]);
    const again = toggleConversationTag(attached, "c3", "tag-vip", true);
    expect(again.find((c) => c.id === "c3")?.tag_ids).toEqual(["tag-vip"]);
    const removed = toggleConversationTag(again, "c3", "tag-vip", false);
    expect(removed.find((c) => c.id === "c3")?.tag_ids).toEqual([]);
  });

  it("valida nomes de etiqueta", () => {
    expect(validateTagName("VIP").ok).toBe(true);
    expect(validateTagName("  ").ok).toBe(false);
    expect(validateTagName("a".repeat(41)).ok).toBe(false);
  });

  it("tem classe de cor para todas as cores conhecidas", () => {
    expect(tagColorClass("violet")).toContain("violet");
    expect(tagColorClass("desconhecida")).toBe(tagColorClass("slate"));
  });
});
