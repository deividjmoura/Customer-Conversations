import { describe, expect, it } from "vitest";
import {
  normalizeConversationContactName,
  resolveConversationContactName,
} from "./contact-name";

describe("WhatsApp conversation contact names", () => {
  it("uses the customer record name for direct chats", () => {
    expect(resolveConversationContactName("direct", " ", "Marina Costa")).toBe("Marina Costa");
  });

  it("does not let a generic chat placeholder hide a saved customer name", () => {
    expect(resolveConversationContactName("direct", "Conversa WhatsApp", "Marina Costa")).toBe("Marina Costa");
  });

  it("uses the group or broadcast title before any customer label", () => {
    expect(resolveConversationContactName("group", "Equipe Comercial", "Cliente")).toBe("Equipe Comercial");
    expect(resolveConversationContactName("broadcast", "Campanha de dezembro", null)).toBe("Campanha de dezembro");
  });

  it("keeps a blank value when no meaningful name exists so the UI can format the contact phone", () => {
    expect(resolveConversationContactName("direct", "Contato sem nome", null)).toBe("");
    expect(normalizeConversationContactName("+55 (47) 99999-0000")).toBeNull();
  });
});
