import { describe, it, expect } from "vitest";
import { getDemoDashboardData, getDemoMessages } from "./demo-data";

describe("demo-data", () => {
  const dashboard = getDemoDashboardData();

  it("está claramente no modo demo", () => {
    expect(dashboard.mode).toBe("demo");
  });

  it("traz conversas ordenadas pela interação mais recente", () => {
    const times = dashboard.conversations.map((c) => c.last_message_at);
    const sorted = [...times].sort((a, b) => b!.localeCompare(a!));
    expect(times).toEqual(sorted);
  });

  it("todas as conversas pertencem à mesma organização demo", () => {
    const orgs = new Set(dashboard.conversations.map((c) => c.organization_id));
    expect(orgs.size).toBe(1);
    expect(dashboard.conversations.length).toBeGreaterThan(0);
  });

  it("cada conversa tem campos obrigatórios para a UI", () => {
    for (const c of dashboard.conversations) {
      expect(c.id).toBeTruthy();
      expect(c.customer_name).toBeTruthy();
      expect(c.customer_phone).toBeTruthy();
      expect(c.seller_name).toBeTruthy();
      expect(c.message_count).toBeGreaterThan(0);
    }
  });

  it("os vendedores disponíveis existem", () => {
    expect(dashboard.sellers.length).toBeGreaterThan(0);
    const sellerIds = new Set(dashboard.sellers.map((s) => s.id));
    for (const c of dashboard.conversations) {
      expect(sellerIds.has(c.seller_id)).toBe(true);
    }
  });

  it("é possível buscar as mensagens de cada conversa", () => {
    for (const c of dashboard.conversations) {
      const messages = getDemoMessages(c.id);
      expect(messages.length).toBe(c.message_count);
      expect(messages.every((m) => m.conversation_id === c.id)).toBe(true);
      expect(messages.every((m) => m.organization_id === c.organization_id)).toBe(true);
    }
  });

  it("retorno vazio para conversa inexistente", () => {
    expect(getDemoMessages("inexistente")).toEqual([]);
  });

  it("os mensagens obedecem a ordem crescente de envio", () => {
    for (const c of dashboard.conversations) {
      const messages = getDemoMessages(c.id);
      const times = messages.map((m) => m.sent_at);
      const sorted = [...times].sort((a, b) => a.localeCompare(b));
      expect(times).toEqual(sorted);
    }
  });
});
