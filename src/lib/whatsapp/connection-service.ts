// Chamadas server-side ao serviço Baileys (Railway).
// O navegador nunca fala com o serviço: token e URL ficam apenas no servidor.
//
// Toda operação é endereçada por conexão (`/connections/<id>/<ação>`), porque
// o serviço pode hospedar várias sessões no mesmo volume. As rotas legadas de
// conexão única continuam aceitas como fallback durante a migração.

export type ServiceActionResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; error: string; code: string; unreachable: boolean };

export function getServiceConfig() {
  return {
    url: process.env.WHATSAPP_SERVICE_URL?.replace(/\/+$/, "") ?? null,
    token: process.env.WHATSAPP_SERVICE_TOKEN ?? null,
    defaultConnectionId: process.env.WHATSAPP_CONNECTION_ID?.trim() || null,
  };
}

export function isConnectionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

/**
 * Normaliza telefone brasileiro/local exatamente como o restante do app.
 *
 * Contrato alineado ao RPC (`^\+[1-9][0-9]{7,14}$`) e ao serviço Baileys
 * (`normalizePairingPhone`: `[1-9]\d{9,14}`): o resultado final tem 10–15
 * dígitos e não começa com zero. Números internacionais exigem o `+`; números
 * locais brasileiros (10/11 dígitos) recebem o prefixo `55`. Isso impede que
 * a interface aceite um número que o RPC ou o serviço rejeitariam no momento
 * do pareamento — uma única fonte de verdade para a normalização.
 */
export function normalizePhone(rawPhone: string): { ok: true; phone: string } | { ok: false; error: string } {
  const raw = String(rawPhone || "").trim();
  const rawDigits = raw.replace(/\D/g, "");
  // Aceita prefixo tronco nacional "0" antes do DDD (ex.: "047 99616-2721" -> "47996162721")
  // apenas quando o usuário não informou "+" explícito de código internacional.
  const digits =
    !raw.startsWith("+") && /^0[1-9]\d{9,10}$/.test(rawDigits) ? rawDigits.slice(1) : rawDigits;
  const phone = raw.startsWith("+")
    ? digits
    : digits.length === 10 || digits.length === 11
      ? `55${digits}`
      : digits;
  if (!/^\d{10,15}$/.test(phone) || !/^[1-9]/.test(phone)) {
    return { ok: false, error: "Informe um número válido, com DDD e código do país quando necessário." };
  }
  return { ok: true, phone };
}

const SERVICE_UNAVAILABLE_MESSAGE =
  "O serviço WhatsApp está temporariamente indisponível para gerar o código. Aguarde alguns instantes e tente novamente.";

/**
 * Classificação sanitizada de falhas de rede do `fetch` (issue #27).
 *
 * O undici encapsula a exceção real em `TypeError: fetch failed` com a causa
 * original em `error.cause` (ex.: `ENOTFOUND`, `ECONNREFUSED`), e o timeout de
 * `AbortSignal.timeout()` chega como `DOMException` `TimeoutError`. A
 * classificação permite diagnosticar web → Baileys (DNS, porta, rede privada,
 * timeout) sem expor URL, token, telefone ou conteúdo.
 */
export type NetworkFailureCode =
  | "timeout"
  | "dns_failure"
  | "connection_refused"
  | "connection_reset"
  | "network_unreachable"
  | "tls_error"
  | "network_error";

export interface NetworkFailureClassification {
  code: NetworkFailureCode;
  /** `error.name` do erro de topo (ex.: "TypeError", "DOMException"). */
  errorName: string;
  /** `cause.code` original quando existir (ex.: "ENOTFOUND", "ECONNREFUSED"). */
  causeCode: string;
}

const DNS_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ESRCH"]);
const REFUSED_CODES = new Set(["ECONNREFUSED"]);
const RESET_CODES = new Set(["ECONNRESET", "EPIPE", "ECONNABORTED"]);
const UNREACHABLE_CODES = new Set(["EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "EADDRNOTAVAIL"]);
const TLS_CODES = new Set([
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

function collectCauseChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    chain.push(current);
    current = (current as Error & { cause?: unknown }).cause;
  }
  return chain;
}

export function classifyNetworkError(error: unknown): NetworkFailureClassification {
  const chain = collectCauseChain(error);
  const errorName = error instanceof Error ? error.name : typeof error === "string" ? error : "Unknown";

  // `AbortSignal.timeout()` rejeita com DOMException TimeoutError (Node ≥17.3).
  const timedOut =
    error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
  if (timedOut) return { code: "timeout", errorName: error.name, causeCode: "" };

  let causeCode = "";
  for (const candidate of chain) {
    const code = (candidate as NodeJS.ErrnoException)?.code;
    if (typeof code === "string" && code) {
      causeCode = code;
      break;
    }
  }

  let code: NetworkFailureCode = "network_error";
  if (causeCode) {
    if (DNS_CODES.has(causeCode)) code = "dns_failure";
    else if (REFUSED_CODES.has(causeCode)) code = "connection_refused";
    else if (RESET_CODES.has(causeCode)) code = "connection_reset";
    else if (UNREACHABLE_CODES.has(causeCode)) code = "network_unreachable";
    else if (TLS_CODES.has(causeCode) || causeCode.startsWith("ERR_TLS") || causeCode.startsWith("CERT_"))
      code = "tls_error";
  }

  return { code, errorName, causeCode };
}

/**
 * Log técnico sanitizado da falha de rede. Registra APENAS: ação, prefixo do
 * UUID da conexão (identificador seguro), nome do erro e código da causa.
 * Nunca registra URL completa, token, telefone, IDs de sessão, chaves ou
 * conteúdo de mensagens (issue #27, item 2).
 */
function logSanitizedNetworkFailure(
  action: string,
  connectionId: string,
  classification: NetworkFailureClassification,
): void {
  console.error(
    JSON.stringify({
      scope: "whatsapp_service_call",
      action,
      connection: `${connectionId.slice(0, 8)}…`,
      network: {
        code: classification.code,
        errorName: classification.errorName,
        causeCode: classification.causeCode,
      },
    }),
  );
}

function unreachableResult(classification: NetworkFailureClassification): ServiceActionResult {
  // A interface continua recebendo a mesma mensagem segura e acionável; o
  // motivo técnico diferenciado fica no `code` e no log do servidor.
  return { ok: false, status: 502, error: SERVICE_UNAVAILABLE_MESSAGE, code: classification.code, unreachable: true };
}

function parseServiceBody(responseText: string): Record<string, unknown> {
  if (!responseText) return {};
  try {
    const parsed: unknown = JSON.parse(responseText);
    if (typeof parsed === "string") return { error: parsed };
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    return {};
  } catch {
    return { error: responseText.trim() };
  }
}

export function describeServiceFailure(status: number, data: Record<string, unknown>): string {
  const code = typeof data.code === "string" ? data.code : "";
  const message = typeof data.error === "string" && data.error.trim() ? data.error.trim() : "";
  switch (code) {
    case "session_already_registered":
      return (
        message ||
        "Este número já possui uma sessão registrada. Use reconectar para restabelecer a sessão ou redefinir a sessão antes de gerar um novo código."
      );
    case "phone_mismatch":
      return message || "O telefone informado não corresponde ao número cadastrado para esta conexão.";
    case "connection_disabled":
      return message || "Esta conexão está desconectada. Reconecte antes de gerar um novo código.";
    case "connect_disabled":
      return "O serviço WhatsApp não está ativado no Railway (WHATSAPP_CONNECT_ENABLED).";
    case "primary_connection_protected":
      return message || "A conexão principal é protegida e não pode ser excluída.";
    case "connection_session_busy":
    case "connection_session_present":
      return message || "Há uma sessão ou credenciais associadas a este número. A exclusão foi bloqueada.";
    case "connection_has_conversations":
      return message || "Este número já possui conversas. O cadastro não pode ser excluído para preservar o histórico.";
    case "phone_confirmation_mismatch":
      return message || "O telefone digitado não corresponde ao cadastro.";
    case "connection_not_found":
      return message || "Conexão não encontrada.";
    case "connection_not_managed":
      return (
        message ||
        "O serviço WhatsApp está em modo de conexão única e não gerencia esta conexão."
      );
    default:
      if (status === 503) return message || SERVICE_UNAVAILABLE_MESSAGE;
      return message || "O serviço WhatsApp recusou a solicitação.";
  }
}

export type ServiceActionOptions = {
  body?: unknown;
  timeoutMs?: number;
  /** Fallback para `/pairing`, `/status` etc. (serviço antigo, uma conexão). */
  allowLegacyFallback?: boolean;
};

/**
 * Executa uma ação em uma conexão específica.
 *
 * `allowLegacyFallback` só vale para a conexão configurada em
 * `WHATSAPP_CONNECTION_ID`: nesse caso, um serviço ainda não atualizado
 * responde 404 na rota nova e a chamada é repetida na rota legada.
 */
export async function callConnectionService(
  connectionId: string,
  action: "pairing" | "status" | "reconnect" | "disconnect" | "reset" | "delete-registration",
  { body, timeoutMs = 30_000, allowLegacyFallback = false }: ServiceActionOptions = {},
): Promise<ServiceActionResult> {
  const { url, token, defaultConnectionId } = getServiceConfig();
  if (!url || !token) {
    return {
      ok: false,
      status: 503,
      error: "O serviço de conexão ainda não está configurado.",
      code: "service_not_configured",
      unreachable: true,
    };
  }
  if (!isConnectionId(connectionId)) {
    return {
      ok: false,
      status: 400,
      error: "Identificador de conexão inválido.",
      code: "invalid_connection_id",
      unreachable: false,
    };
  }

  const call = async (path: string) => {
    const method = action === "status" ? "GET" : action === "delete-registration" ? "DELETE" : "POST";
    return fetch(`${url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(method !== "GET" ? { "content-type": "application/json" } : {}),
      },
      ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  const finish = async (response: Response): Promise<ServiceActionResult> => {
    const text = await response.text();
    const data = parseServiceBody(text);
    if (response.ok) return { ok: true, status: response.status, data };
    return {
      ok: false,
      status: response.status,
      error: describeServiceFailure(response.status, data),
      code: typeof data.code === "string" ? data.code : "service_error",
      unreachable: false,
    };
  };

  try {
    const scoped = await call(`/connections/${connectionId}/${action}`);
    if (scoped.status === 404 && allowLegacyFallback && connectionId === defaultConnectionId) {
      const legacy = await call(`/${action}`);
      return finish(legacy);
    }
    return finish(scoped);
  } catch (error) {
    // Issue #27: a exceção original nunca é descartada sem diagnóstico.
    // DNS (ENOTFOUND/EAI_AGAIN), recusa (ECONNREFUSED), timeout e erros HTTP
    // agora produzem códigos distintos no backend; a UI segue com a mensagem
    // segura. Nenhum dado sensível vai para o log.
    const classification = classifyNetworkError(error);
    logSanitizedNetworkFailure(action, connectionId, classification);
    return unreachableResult(classification);
  }
}

/** Consulta agregada usada pelo painel de conexões. */
export async function fetchServiceConnections(): Promise<
  { ok: true; connections: Record<string, unknown>[] } | { ok: false; error: string }
> {
  const { url, token } = getServiceConfig();
  if (!url || !token) return { ok: false, error: "O serviço de conexão ainda não está configurado." };
  try {
    const response = await fetch(`${url}/connections`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return { ok: false, error: "O serviço WhatsApp não respondeu." };
    const parsed = (await response.json()) as { connections?: unknown };
    const connections = Array.isArray(parsed.connections)
      ? (parsed.connections.filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
        ) as Record<string, unknown>[])
      : [];
    return { ok: true, connections };
  } catch (error) {
    const classification = classifyNetworkError(error);
    logSanitizedNetworkFailure("connections", "00000000", classification);
    return { ok: false, error: "O serviço WhatsApp está indisponível." };
  }
}
