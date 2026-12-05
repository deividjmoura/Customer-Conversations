import { describe, expect, it } from "vitest";
import type { Message, MessageStatus } from "@/lib/types";
import { mergeConversationMessages } from "./merge-conversation-messages";

function message(id: string, status: MessageStatus | null, sentAt = "2026-12-05T10:00:00.000Z"): Message {
  return { id, status, sent_at: sentAt } as unknown as Message;
}

describe("mergeConversationMessages delivery status", () => {
  it("does not clear a delivered/read status when a stale HTTP snapshot has null", () => {
    const merged = mergeConversationMessages(
      [message("m1", "read")],
      [message("m1", null)],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].status).toBe("read");
  });

  it("does not regress read to delivered or sent", () => {
    const merged = mergeConversationMessages(
      [message("m1", "read")],
      [message("m1", "delivered")],
    );
    expect(merged[0].status).toBe("read");
  });

  it("advances delivered to read", () => {
    const merged = mergeConversationMessages(
      [message("m1", "delivered")],
      [message("m1", "read")],
    );
    expect(merged[0].status).toBe("read");
  });

  it("keeps stable ordering and merges duplicate IDs", () => {
    const merged = mergeConversationMessages(
      [message("m2", "sent", "2026-12-05T10:01:00.000Z"), message("m1", null)],
      [message("m1", "delivered")],
    );
    expect(merged.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(merged[0].status).toBe("delivered");
  });
});
