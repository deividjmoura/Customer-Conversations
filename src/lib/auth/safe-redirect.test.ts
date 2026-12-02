import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./safe-redirect";

describe("safeRedirectPath", () => {
  const origin = "https://app.example.com";

  it("preserves a same-origin path, query and fragment", () => {
    expect(safeRedirectPath("/dashboard?tab=open#latest", origin)).toBe(
      "/dashboard?tab=open#latest",
    );
  });

  it.each([
    null,
    "",
    "dashboard",
    "https://evil.example",
    "//evil.example",
    "@evil.example",
    "/\\\\evil.example",
    "/\\\\@evil.example",
  ])("falls back for an unsafe destination: %s", (next) => {
    expect(safeRedirectPath(next, origin)).toBe("/dashboard");
  });

  it("rejects a URL that normalizes to another origin", () => {
    expect(safeRedirectPath("/\\\\evil.example/path", origin)).toBe(
      "/dashboard",
    );
  });

  it("allows an encoded slash as an ordinary same-origin path", () => {
    expect(safeRedirectPath("/%2F%2Fevil.example", origin)).toBe(
      "/%2F%2Fevil.example",
    );
  });
});
