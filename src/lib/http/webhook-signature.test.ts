import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { constantTimeTokenEquals, verifyHmacSignature } from "./webhook-signature";

describe("verifyHmacSignature & constantTimeTokenEquals", () => {
  const secret = "s".repeat(32);
  const payload = JSON.stringify({ event: "message", id: "123" });

  it("aceita assinatura HMAC-SHA256 autêntica e rejeita adulteração de 1 bit ou tamanho inválido", () => {
    const digest = createHmac("sha256", secret).update(payload).digest("hex");
    expect(verifyHmacSignature(payload, `sha256=${digest}`, secret)).toBe(true);
    expect(verifyHmacSignature(payload + " ", `sha256=${digest}`, secret)).toBe(false);
    expect(verifyHmacSignature(payload, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyHmacSignature(payload, null, secret)).toBe(false);
  });

  it("compara Bearer tokens em tempo constante sem vazar comprimento", () => {
    expect(constantTimeTokenEquals(`Bearer ${secret}`, secret)).toBe(true);
    expect(constantTimeTokenEquals(`Bearer ${secret}x`, secret)).toBe(false);
    expect(constantTimeTokenEquals("Basic abc", secret)).toBe(false);
  });
});
