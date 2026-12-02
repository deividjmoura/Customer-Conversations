import { describe, it, expect } from "vitest";
import {
  validateInboundEvent,
  isInboundEvent,
  type NormalizedInboundEvent,
  type ConnectionStatusEvent,
} from "./types";

const validInbound: NormalizedInboundEvent = {
  provider: "baileys",
  external_message_id: "ext-1",
  customer_phone: "+5521900000001",
  connection_phone: "+5511900000000",
  message_type: "text",
  content: "Olá!",
  timestamp: "2026-12-01T10:00:00.000Z",
};

describe("validateInboundEvent", () => {
  it("aceita um evento inbound válido", () => {
    expect(validateInboundEvent(validInbound)?.external_message_id).toBe("ext-1");
  });

  it("normaliza content nulo e media ausente", () => {
    const ev = validateInboundEvent({ ...validInbound, content: undefined });
    expect(ev?.content).toBeNull();
    expect(ev?.media).toBeNull();
    expect(ev?.sender_name).toBeNull();
  });

  it("recusa null / não objeto", () => {
    expect(validateInboundEvent(null)).toBeNull();
    expect(validateInboundEvent("texto")).toBeNull();
    expect(validateInboundEvent(42)).toBeNull();
  });

  it("recusa quando faltam campos obrigatórios", () => {
    expect(validateInboundEvent({ ...validInbound, external_message_id: "" })).toBeNull();
    expect(
      validateInboundEvent({ ...validInbound, customer_phone: 123 as unknown as string }),
    ).toBeNull();
    expect(
      validateInboundEvent({ ...validInbound, timestamp: "" }),
    ).toBeNull();
  });

  it("recusa tipos de mensagem inválidos", () => {
    expect(
      validateInboundEvent({
        ...validInbound,
        message_type: "sticker" as unknown as NormalizedInboundEvent["message_type"],
      }),
    ).toBeNull();
  });

  it("aceita todos os tipos de mensagem suportados", () => {
    for (const type of ["text", "image", "audio", "video", "document"] as const) {
      expect(
        validateInboundEvent({ ...validInbound, message_type: type })?.message_type,
      ).toBe(type);
    }
  });

  it("mantém o provider e usa 'unknown' quando ausente", () => {
    expect(validateInboundEvent({ ...validInbound, provider: undefined })?.provider).toBe(
      "unknown",
    );
    expect(validateInboundEvent({ ...validInbound })?.provider).toBe("baileys");
  });

  it("preserva objetos media válidos", () => {
    const ev = validateInboundEvent({
      ...validInbound,
      message_type: "document",
      media: { mime_type: "application/pdf", filename: "doc.pdf", size_bytes: 1200 },
    });
    expect(ev?.media?.filename).toBe("doc.pdf");
    expect(ev?.media?.size_bytes).toBe(1200);
  });
});

describe("isInboundEvent", () => {
  it("detecta evento de mensagem", () => {
    expect(isInboundEvent(validInbound)).toBe(true);
  });

  it("rejeita evento de status de conexão", () => {
    const status: ConnectionStatusEvent = {
      provider: "baileys",
      connection_phone: "+5511900000000",
      status: "connected",
      timestamp: "2026-12-01T10:00:00.000Z",
    };
    expect(isInboundEvent(status)).toBe(false);
  });
});

describe("validateInboundEvent — contrato de integridade (escopo #8, #10)", () => {
  it("exige connection_phone válido (campo obrigatório do contrato)", () => {
    expect(validateInboundEvent({ ...validInbound, connection_phone: undefined })).toBeNull();
    expect(validateInboundEvent({ ...validInbound, connection_phone: "11999999999" })).toBeNull();
  });

  it("recusa external_message_id ausente, vazio ou acima do limite", () => {
    expect(validateInboundEvent({ ...validInbound, external_message_id: "" })).toBeNull();
    expect(
      validateInboundEvent({ ...validInbound, external_message_id: "a".repeat(201) }),
    ).toBeNull();
  });

  it("recusa timestamp inválido", () => {
    expect(validateInboundEvent({ ...validInbound, timestamp: "not-a-date" })).toBeNull();
    expect(
      validateInboundEvent({ ...validInbound, timestamp: "2026-13-40T00:00:00Z" }),
    ).toBeNull();
  });

  it("trunca content para o limite de 65536 caracteres", () => {
    const ev = validateInboundEvent({ ...validInbound, content: "x".repeat(70000) });
    expect(ev?.content?.length).toBe(65536);
  });
});
