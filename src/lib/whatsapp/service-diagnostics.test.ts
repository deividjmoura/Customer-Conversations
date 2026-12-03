import { describe, expect, it, vi } from "vitest";
import { diagnoseService } from "../../../scripts/diagnose-whatsapp-service.mjs";

const env = { WHATSAPP_SERVICE_URL: "http://service.example:8080", WHATSAPP_SERVICE_TOKEN: "secret" };

describe("read-only web → Baileys probe (#27)", () => {
  it("só faz GET de health e connections e nunca retorna corpo, URL ou token", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response('{"connections":[{"phone":"private"}]}'));
    const result = await diagnoseService({ env, fetchImpl });
    expect(result).toEqual([
      { action: "health", code: "http_ok", status: 200 },
      { action: "authenticated_read", code: "http_ok", status: 200 },
    ]);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([`${env.WHATSAPP_SERVICE_URL}/health`, `${env.WHATSAPP_SERVICE_URL}/connections`]);
    for (const [, options] of fetchImpl.mock.calls) {
      expect(options.method).toBe("GET");
      expect(options.redirect).toBe("error");
      expect(options.body).toBeUndefined();
    }
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({});
    expect(fetchImpl.mock.calls[1][1].headers).toEqual({ authorization: "Bearer secret" });
    expect(JSON.stringify(result)).not.toMatch(/secret|private|service.example/);
  });

  it("diferencia autenticação HTTP de serviço inacessível", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await diagnoseService({ env, fetchImpl })).toContainEqual({ action: "authenticated_read", code: "http_error", status: 401 });
  });

  it("retorna causa DNS sanitizada sem tentar qualquer operação mutável", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("private host", { cause: { code: "ENOTFOUND" } }));
    const result = await diagnoseService({ env, fetchImpl });
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ action: "health", code: "dns_failure", errorName: "TypeError", causeCode: "ENOTFOUND" });
  });

  it("não chama rede se faltam variáveis ou URL contém credenciais", async () => {
    const fetchImpl = vi.fn();
    expect(await diagnoseService({ env: {}, fetchImpl })).toEqual([{ action: "configuration", code: "service_not_configured" }]);
    expect(await diagnoseService({ env: { ...env, WHATSAPP_SERVICE_URL: "http://user:password@service.example" }, fetchImpl })).toEqual([{ action: "configuration", code: "invalid_service_url" }]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
