// Execute no container WEB. Apenas GET: não inicia runtime, sessão ou pareamento.
import { pathToFileURL } from "node:url";
import { classifyNetworkError } from "../src/lib/whatsapp/connection-service.ts";

/** @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options] */
export async function diagnoseService({ env = process.env, fetchImpl = fetch } = {}) {
  const base = env.WHATSAPP_SERVICE_URL?.replace(/\/+$/, "");
  const token = env.WHATSAPP_SERVICE_TOKEN;
  if (!base || !token) return [{ action: "configuration", code: "service_not_configured" }];
  try {
    const url = new URL(base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      return [{ action: "configuration", code: "invalid_service_url" }];
    }
  } catch {
    return [{ action: "configuration", code: "invalid_service_url" }];
  }

  const results = [];
  // /health confirma HTTP; /connections confirma autenticação sem chamar
  // status de uma sessão específica. Nunca imprimimos o corpo da resposta.
  for (const [action, path, authenticated] of [
    ["health", "/health", false],
    ["authenticated_read", "/connections", true],
  ]) {
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method: "GET",
        headers: authenticated ? { authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
        cache: "no-store",
      });
      results.push({ action, code: response.ok ? "http_ok" : "http_error", status: response.status });
      await response.body?.cancel();
    } catch (error) {
      results.push({ action, ...classifyNetworkError(error) });
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await diagnoseService();
  for (const result of results) console.log(JSON.stringify(result));
  if (results.some((result) => result.code !== "http_ok")) process.exitCode = 1;
}
