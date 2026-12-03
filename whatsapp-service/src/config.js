import path from "node:path";
import { isConnectionId } from "./multi-session-helpers.js";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function boundedInt(name, value, min, max) {
  if (value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function loadConfig() {
  const enabled = process.env.WHATSAPP_CONNECT_ENABLED === "true";
  const authDir = process.env.WHATSAPP_AUTH_DIR || "/app/data/whatsapp-auth";
  const connectionId = process.env.WHATSAPP_CONNECTION_ID?.trim() || null;
  // Multi-sessão é o padrão: o mesmo serviço/volume atende a conexão legada
  // (raiz do volume, número principal) e conexões adicionais em subdiretórios
  // isolados. WHATSAPP_MULTI_SESSION=false restaura o modo de conexão única.
  const multiSession = process.env.WHATSAPP_MULTI_SESSION !== "false";
  // Escopo opcional: em cenários com mais de um deployment no Railway, cada
  // deployment deve listar apenas as conexões que gerencia para não abrir
  // sockets concorrentes do mesmo número.
  const managedConnectionIds = (process.env.WHATSAPP_MANAGED_CONNECTION_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  // Diretório de estado durável (WAL da fila de ingestão). Fica FORA do
  // diretório de autenticação: um reset de sessão nunca apaga mensagens
  // pendentes de persistência. Padrão: irmão do authDir no mesmo volume.
  const stateDir = process.env.WHATSAPP_STATE_DIR?.trim() ||
    path.join(path.dirname(authDir), "whatsapp-state");

  // Ritmo do reconciliador do outbox e carência para resolver estados
  // ambíguos (tempo mínimo antes de declarar falha definitiva sem eco).
  const outboxReconcileIntervalMs = boundedInt(
    "WHATSAPP_OUTBOX_RECONCILE_INTERVAL_MS",
    process.env.WHATSAPP_OUTBOX_RECONCILE_INTERVAL_MS?.trim(),
    1_000, 3_600_000,
  ) ?? 15_000;
  const outboxAmbiguousGraceMs = boundedInt(
    "WHATSAPP_OUTBOX_AMBIGUOUS_GRACE_MS",
    process.env.WHATSAPP_OUTBOX_AMBIGUOUS_GRACE_MS?.trim(),
    60_000, 86_400_000,
  ) ?? 600_000;

  if (!enabled) {
    return {
      enabled: false,
      multiSession,
      authDir,
      stateDir,
      connectionId,
      managedConnectionIds,
      pairingToken: null,
      outboxReconcileIntervalMs,
      outboxAmbiguousGraceMs,
    };
  }

  const supabaseUrl = required("SUPABASE_URL").replace(/\/$/, "");
  const serviceRoleKey = required("SUPABASE_SERVICE_ROLE_KEY");
  const pairingToken = required("WHATSAPP_PAIRING_TOKEN");

  if (!/^https:\/\//.test(supabaseUrl)) throw new Error("SUPABASE_URL must use HTTPS");
  if (connectionId && !isConnectionId(connectionId)) throw new Error("WHATSAPP_CONNECTION_ID must be a UUID");
  if (managedConnectionIds.some((id) => !isConnectionId(id))) {
    throw new Error("WHATSAPP_MANAGED_CONNECTION_IDS must contain only UUIDs separated by commas");
  }
  if (!multiSession && !connectionId) {
    throw new Error("WHATSAPP_CONNECTION_ID is required when WHATSAPP_MULTI_SESSION is false");
  }
  if (pairingToken.length < 32) throw new Error("WHATSAPP_PAIRING_TOKEN must contain at least 32 characters");

  return {
    enabled,
    supabaseUrl,
    serviceRoleKey,
    connectionId,
    pairingToken,
    authDir,
    stateDir,
    multiSession,
    managedConnectionIds,
    outboxReconcileIntervalMs,
    outboxAmbiguousGraceMs,
  };
}
