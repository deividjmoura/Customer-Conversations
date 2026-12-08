import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("legacy /d dashboard alias", () => {
  it("redirects to the canonical dashboard without bypassing middleware auth", () => {
    const request = new Request("https://customer-conversations.example/d");
    const response = GET(request as never);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://customer-conversations.example/dashboard");
  });
});
