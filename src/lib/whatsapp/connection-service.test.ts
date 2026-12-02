import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callConnectionService,
  describeServiceFailure,
  isConnectionId,
  normalizePhone,
} from "./connection-service";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";

describe("normalizePhone", () => {
  it("adiciona +55 em números locais brasileiros", () => {
    expect(normalizePhone("4796162721")).toEqual({ ok: true, phone: "554796162721" });
    expect(normalizePhone("(47) 99616-2721")).toEqual({ ok: true, phone: "5547996162721" });
  });

  it("mantém números internacionais", () => {
    expect(normalizePhone("+5547992209877")).toEqual({ ok: true, phone: "5547992209877" });
  });

  it("rejeita entradas curtas ou com zero inicial", () => {
    expect(normalizePhone("123").ok).toBe(false);
    expect(normalizePhone("+0123456789").ok).toBe(false);
  });
});

describe("isConnectionId", () => {
  it("aceita apenas UUID", () => {
    expect(isConnectionId(CONNECTION_ID)).toBe(true);
    expect(isConnectionId("../../etc/passwd")).toBe(false);
    expect(isConnectionId("")).toBe(false);
    expect(isConnectionId(null)).toBe(false);
  });
});

describe("describeServiceFailure", () => {
  it("explica cada erro conhecido do serviço", () => {
    expect(describeServiceFailure(409, { error: "x", code: "session_already_registered" })).toBe("x");
    expect(describeServiceFailure(409, { code: "session_already_registered" })).toContain("sessão registrada");
    expect(describeServiceFailure(400, { code: "phone_mismatch" })).toContain("não corresponde");
    expect(describeServiceFailure(409, { code: "connection_disabled" })).toContain("Reconecte");
    expect(describeServiceFailure(503, { code: "connect_disabled" })).toContain("WHATSAPP_CONNECT_ENABLED");
    expect(describeServiceFailure(503, { code: "other" })).toContain("indisponível");
  });
});

describe("callConnectionService", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("retorna erro claro quando o serviço não está configurado", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "");
    const result = await callConnectionService(CONNECTION_ID, "pairing");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("service_not_configured");
      expect(result.status).toBe(503);
    }
  });

  it("rejeita connection id inválido sem chamar a rede", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const result = await callConnectionService("../etc", "pairing");
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marca indisponibilidade de rede como unreachable", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const result = await callConnectionService(CONNECTION_ID, "status");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unreachable).toBe(true);
      expect(result.error).toContain("indisponível");
    }
  });
});
