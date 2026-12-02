import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getMessagesMock } = vi.hoisted(() => ({ getMessagesMock: vi.fn() }));

vi.mock("@/lib/data/conversations", () => ({ getConversationMessages: getMessagesMock }));

import { GET } from "./route";

const SITE = "https://customer-conversations.example";

function call(query: string, id = "conversation-1") {
  return GET(new NextRequest(`${SITE}/api/conversations/${id}/messages${query}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/conversations/[id]/messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getMessagesMock.mockResolvedValue({
      messages: [],
      hasMore: false,
      nextBefore: null,
      nextBeforeId: null,
      error: null,
    });
  });

  it("repassa cursor e limite para a consulta paginada", async () => {
    const before = "2026-01-02T10:00:00.000Z";
    const beforeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const response = await call(`?limit=25&before=${encodeURIComponent(before)}&beforeId=${beforeId}`);

    expect(response.status).toBe(200);
    expect(getMessagesMock).toHaveBeenCalledWith("conversation-1", {
      limit: 25,
      before,
      beforeId,
    });
  });

  it("rejeita limite e cursor inválidos", async () => {
    expect((await call("?limit=0")).status).toBe(400);
    expect((await call("?limit=abc")).status).toBe(400);
    expect((await call("?before=ontem")).status).toBe(400);
    expect(getMessagesMock).not.toHaveBeenCalled();
  });

  it("retorna 404 quando a conversa não existe", async () => {
    getMessagesMock.mockResolvedValue({
      messages: [],
      hasMore: false,
      nextBefore: null,
      nextBeforeId: null,
      error: "Conversa não encontrada.",
    });
    expect((await call("")).status).toBe(404);
  });

  it("devolve metadados de paginação", async () => {
    getMessagesMock.mockResolvedValue({
      messages: [{ id: "m1" }],
      hasMore: true,
      nextBefore: "2026-01-01T00:00:00.000Z",
      nextBeforeId: "m1",
      error: null,
    });
    const response = await call("");
    expect(await response.json()).toEqual({
      messages: [{ id: "m1" }],
      hasMore: true,
      nextBefore: "2026-01-01T00:00:00.000Z",
      nextBeforeId: "m1",
    });
  });
});
