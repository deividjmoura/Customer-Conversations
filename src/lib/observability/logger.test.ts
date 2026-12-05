import { describe, expect, it } from "vitest";
import { redactSensitiveFields, resolveRequestId } from "./logger";

describe("observability logger & PII/secret redaction", () => {
  it("redige tokens JWT/Bearer, chaves sensíveis, telefones, JIDs, e-mails e corpos de mensagem", () => {
    const raw = {
      requestId: "req-12345678",
      authorization: "Bearer super-secret-pairing-token-123456",
      phone: "+5547999991234",
      content: "Segredo comercial do cliente",
      nested: {
        email: "cliente@empresa.com.br",
        note: "Contato de +5511988887777 via 5511988887777@s.whatsapp.net usando Bearer abc.def.ghi",
      },
    };

    const sanitized = redactSensitiveFields(raw) as Record<string, unknown>;
    const serialized = JSON.stringify(sanitized);

    expect(sanitized.requestId).toBe("req-12345678");
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.phone).toBe("[REDACTED]");
    expect(sanitized.content).toBe("[REDACTED]");
    expect(serialized).not.toContain("super-secret-pairing-token");
    expect(serialized).not.toContain("Segredo comercial");
    expect(serialized).not.toContain("cliente@empresa.com.br");
    expect(serialized).not.toContain("5511988887777");
  });

  it("preserva x-request-id seguro e substitui cabeçalhos malformados por UUID", () => {
    const valid = resolveRequestId({ headers: { get: () => "trace_abc-123456" } });
    expect(valid).toBe("trace_abc-123456");

    const injected = resolveRequestId({ headers: { get: () => "bad\r\nheader" } });
    expect(injected).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
