import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callConnectionService,
  classifyNetworkError,
  describeServiceFailure,
  isConnectionId,
  normalizePhone,
} from "./connection-service";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";

describe("normalizePhone", () => {
  it("adiciona +55 em números locais brasileiros", () => {
    expect(normalizePhone("4796162721")).toEqual({ ok: true, phone: "554796162721" });
    expect(normalizePhone("(47) 99616-2721")).toEqual({ ok: true, phone: "5547996162721" });
    expect(normalizePhone("(047) 99616-2721")).toEqual({ ok: true, phone: "5547996162721" });
  });

  it("mantém números internacionais", () => {
    expect(normalizePhone("+5547992209877")).toEqual({ ok: true, phone: "5547992209877" });
  });

  it("rejeita entradas curtas ou com zero inicial", () => {
    expect(normalizePhone("123").ok).toBe(false);
    expect(normalizePhone("+0123456789").ok).toBe(false);
  });

  it("aceita números internacionais com + (E.164)", () => {
    // EUA: 10 dígitos após o +.
    expect(normalizePhone("+14155551234")).toEqual({ ok: true, phone: "14155551234" });
    // Reino Unido: 10 dígitos.
    expect(normalizePhone("+447700123456")).toEqual({ ok: true, phone: "447700123456" });
    // 11 dígitos, também válido.
    expect(normalizePhone("+5511999999999")).toEqual({ ok: true, phone: "5511999999999" });
  });

  it("rejeita número internacional com + mas com zero inicial após o +", () => {
    expect(normalizePhone("+0123456789").ok).toBe(false);
  });

  it("rejeita números com + mas com menos de 10 dígitos (contrato E.164 mínimo)", () => {
    expect(normalizePhone("+123456789").ok).toBe(false); // 9 dígitos
    expect(normalizePhone("+12345678").ok).toBe(false); // 8 dígitos
  });

  it("rejeita números com + e mais de 15 dígitos", () => {
    expect(normalizePhone("+1234567890123456").ok).toBe(false); // 16 dígitos
  });

  it("mantém 15 dígitos como limite máximo válido", () => {
    expect(normalizePhone("+551199999999999").ok).toBe(true);
  });

  it("ignora espaços e separadores ao normalizar", () => {
    expect(normalizePhone("  +55 47 99616-2721  ")).toEqual({ ok: true, phone: "5547996162721" });
    expect(normalizePhone("(47) 99616-2721")).toEqual({ ok: true, phone: "5547996162721" });
  });

  it("rejeita entrada vazia ou não-string", () => {
    expect(normalizePhone("").ok).toBe(false);
    expect(normalizePhone(undefined as unknown as string).ok).toBe(false);
    expect(normalizePhone(null as unknown as string).ok).toBe(false);
  });

  it("não prefixa 55 em número internacional sem + que já tem 12+ dígitos", () => {
    // 12 dígitos sem + não é brasileiro (10/11 dígitos): não recebe 55.
    expect(normalizePhone("141555512345")).toEqual({ ok: true, phone: "141555512345" });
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
    // Forma real do undici: errno em `code` (não na mensagem).
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
    );
    const result = await callConnectionService(CONNECTION_ID, "status");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unreachable).toBe(true);
      expect(result.error).toContain("indisponível");
      expect(result.code).toBe("connection_refused");
    }
  });

  it("diferencia falha de DNS e registra log sanitizado (sem URL/token/telefone)", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "super-secret-token");
    const failure = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo failed"), { code: "ENOTFOUND" }),
    });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(failure);
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await callConnectionService(CONNECTION_ID, "pairing", { body: { phone: "5547992209877" } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("dns_failure");
      expect(result.unreachable).toBe(true);
      // Mensagem segura e acionável para a interface.
      expect(result.error).toContain("indisponível");
    }

    const raw = logSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
    expect(raw).toContain('"scope":"whatsapp_service_call"');
    expect(raw).toContain('"action":"pairing"');
    expect(raw).toContain('"code":"dns_failure"');
    expect(raw).toContain('"causeCode":"ENOTFOUND"');
    // Sanitização: nada de URL, token, telefone ou UUID completo.
    expect(raw).not.toContain("service.example");
    expect(raw).not.toContain("super-secret-token");
    expect(raw).not.toContain("5547992209877");
    expect(raw).not.toContain(CONNECTION_ID);
    expect(raw).toContain(`${CONNECTION_ID.slice(0, 8)}…`);
  });

  it("diferencia conexão recusada (porta privada não exposta)", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    const failure = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" }),
    });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(failure);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await callConnectionService(CONNECTION_ID, "pairing");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("connection_refused");
  });

  it("diferencia timeout do AbortSignal (DOMException TimeoutError)", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("The operation was timed out", "TimeoutError"),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await callConnectionService(CONNECTION_ID, "pairing");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("timeout");
  });

  it("diferencia erro HTTP do serviço (não é unreachable)", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Falha interna", code: "internal_error" }), { status: 500 }),
    );
    const result = await callConnectionService(CONNECTION_ID, "pairing");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unreachable).toBe(false);
      expect(result.code).toBe("internal_error");
      expect(result.status).toBe(500);
      expect(result.error).toBe("Falha interna");
    }
  });

  it("preserva rejeição específica do Baileys no pareamento", async () => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "token");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Já registrada", code: "session_already_registered" }), { status: 409 }),
    );
    const result = await callConnectionService(CONNECTION_ID, "pairing");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("session_already_registered");
      expect(result.status).toBe(409);
      expect(result.unreachable).toBe(false);
    }
  });
});

describe("classifyNetworkError", () => {
  it("classifica a causa original encapsulada pelo undici", () => {
    const wrapped = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("x"), { code: "EAI_AGAIN" }),
    });
    expect(classifyNetworkError(wrapped)).toEqual({
      code: "dns_failure",
      errorName: "TypeError",
      causeCode: "EAI_AGAIN",
    });

    const refused = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }),
    });
    expect(classifyNetworkError(refused).code).toBe("connection_refused");

    const reset = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("x"), { code: "ECONNRESET" }),
    });
    expect(classifyNetworkError(reset).code).toBe("connection_reset");

    const unreachable = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("x"), { code: "EHOSTUNREACH" }),
    });
    expect(classifyNetworkError(unreachable).code).toBe("network_unreachable");

    const tls = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("x"), { code: "CERT_HAS_EXPIRED" }),
    });
    expect(classifyNetworkError(tls).code).toBe("tls_error");
  });

  it("classifica timeout de AbortSignal e fallback genérico", () => {
    expect(classifyNetworkError(new DOMException("timed out", "TimeoutError")).code).toBe("timeout");
    expect(classifyNetworkError(new DOMException("aborted", "AbortError")).code).toBe("timeout");
    expect(classifyNetworkError(new Error("boom"))).toEqual({
      code: "network_error",
      errorName: "Error",
      causeCode: "",
    });
  });
});

describe("network diagnostics regression (#27)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"])(
    "classifica timeout undici/socket %s", (code) => {
      expect(classifyNetworkError(new TypeError("fetch failed", { cause: { code } }))).toEqual({
        code: "timeout", errorName: "TypeError", causeCode: code,
      });
    },
  );

  it("lê causas de AggregateError IPv4/IPv6 sem loop em causas cíclicas", () => {
    const cause = Object.assign(new Error("private host"), { code: "ECONNREFUSED" });
    const aggregate = new AggregateError([cause], "private address");
    aggregate.cause = aggregate;
    expect(classifyNetworkError(new TypeError("fetch failed", { cause: aggregate })).code).toBe("connection_refused");
  });

  it("não inclui strings, nomes ou códigos arbitrários nos diagnósticos", () => {
    const secret = "https://private.example/token/secret-phone";
    expect(classifyNetworkError(secret)).toEqual({ code: "network_error", errorName: "Unknown", causeCode: "" });
    const error = Object.assign(new Error(secret), { name: secret, code: secret });
    expect(classifyNetworkError(error)).toEqual({ code: "network_error", errorName: "Unknown", causeCode: "" });
  });

  it.each([false, true])("captura erro ao ler corpo HTTP (fallback legado: %s)", async (legacy) => {
    vi.stubEnv("WHATSAPP_SERVICE_URL", "https://service.example");
    vi.stubEnv("WHATSAPP_SERVICE_TOKEN", "secret-token");
    vi.stubEnv("WHATSAPP_CONNECTION_ID", CONNECTION_ID);
    const response = new Response(null, { status: 200 });
    vi.spyOn(response, "text").mockRejectedValue(new TypeError("terminated", {
      cause: Object.assign(new Error("private data"), { code: "UND_ERR_BODY_TIMEOUT" }),
    }));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    if (legacy) fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    fetchMock.mockResolvedValueOnce(response);
    const logs = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await callConnectionService(CONNECTION_ID, "status", { allowLegacyFallback: legacy });
    expect(result).toMatchObject({ ok: false, code: "timeout", status: 502, unreachable: true });
    expect(logs).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logs.mock.calls)).not.toMatch(/private data|service.example|secret-token/);
  });
});
