import { createServer } from "node:http";
import pino from "pino";
import { loadConfig } from "./config.js";
import { createSupabaseRpc } from "./supabase.js";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
import { matchesBearerToken } from "./http-helpers.js";
import {
  isConnectionId,
  legacyActionForPath,
  normalizePairingPhone,
  pairingErrorPayload,
  parseConnectionPath,
} from "./multi-session-helpers.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
const runtime = new MultiSessionRuntime({ config, supabase, logger });

function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 4096) throw new Error("request_too_large");
  }
  return body ? JSON.parse(body) : {};
}

function authorized(request) {
  return matchesBearerToken(request.headers.authorization, config.pairingToken);
}

function requireEnabled(response) {
  if (config.enabled) return false;
  sendJson(response, 503, {
    error: "O serviço WhatsApp não está ativado (WHATSAPP_CONNECT_ENABLED).",
    code: "connect_disabled",
  });
  return true;
}

function failed(response, error, context) {
  const { status, payload } = pairingErrorPayload(error);
  if (status >= 500) logger.warn("WhatsApp operation failed.", { ...context, code: payload.code });
  return sendJson(response, status, payload);
}

async function handlePairing(connectionId, request, response) {
  if (requireEnabled(response)) return;
  let body;
  try {
    body = await readJson(request);
  } catch {
    return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
  }
  const normalized = normalizePairingPhone(body.phone);
  if (!normalized.ok) {
    return sendJson(response, 400, { error: normalized.error, code: "invalid_phone" });
  }
  try {
    const result = await runtime.requestPairing(connectionId, normalized.phone);
    return sendJson(response, 200, result);
  } catch (error) {
    return failed(response, error, { connectionId, action: "pairing" });
  }
}

async function handleStatus(connectionId, response) {
  if (requireEnabled(response)) return;
  try {
    return sendJson(response, 200, await runtime.status(connectionId));
  } catch (error) {
    return failed(response, error, { connectionId, action: "status" });
  }
}

async function handleReconnect(connectionId, response) {
  if (requireEnabled(response)) return;
  try {
    const result = await runtime.reconnect(connectionId);
    return sendJson(response, 202, result);
  } catch (error) {
    return failed(response, error, { connectionId, action: "reconnect" });
  }
}

async function handleDisconnect(connectionId, response) {
  if (requireEnabled(response)) return;
  try {
    const result = await runtime.disconnect(connectionId);
    return sendJson(response, 200, result);
  } catch (error) {
    return failed(response, error, { connectionId, action: "disconnect" });
  }
}

async function handleDeleteRegistration(connectionId, request, response) {
  if (requireEnabled(response)) return;
  let body = {};
  try {
    body = await readJson(request);
  } catch {
    return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
  }
  const expectedPhone = typeof body.expectedPhone === "string" ? body.expectedPhone.trim() : "";
  if (!expectedPhone) return sendJson(response, 400, { error: "Confirme o telefone exato antes de excluir.", code: "invalid_phone_confirmation" });
  try {
    const result = await runtime.deleteUnpairedRegistration(connectionId, expectedPhone);
    return sendJson(response, 200, { ok: true, connection: result });
  } catch (error) {
    return failed(response, error, { connectionId, action: "delete-registration" });
  }
}

async function handleReset(connectionId, request, response) {
  if (requireEnabled(response)) return;
  let body = {};
  try {
    body = await readJson(request);
  } catch {
    return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
  }
  try {
    const result = await runtime.reset(connectionId, body.confirm === true);
    return sendJson(response, 202, { ...result, message: "Estado de autenticação reiniciado; conexão limpa iniciada." });
  } catch (error) {
    return failed(response, error, { connectionId, action: "reset" });
  }
}

/**
 * Envio de texto pela sessão da conexão informada.
 *
 * Contrato esperado pelo app (rota autenticada do Next.js):
 *   { connectionId: UUID, phone: "5511999999999", text: "Mensagem" }
 * Resposta de sucesso: { accepted: true, messageId: "<id Baileys>" }.
 * A mensagem é persistida (direction outbound, source live) ANTES do aceite;
 * falhas de envio/persistência viram respostas de erro específicas.
 */
async function handleSend(connectionId, body, response) {
  if (requireEnabled(response)) return;
  try {
    const result = await runtime.send(connectionId, body?.phone, body?.text);
    return sendJson(response, 200, { accepted: true, messageId: result.messageId });
  } catch (error) {
    return failed(response, error, { connectionId, action: "send" });
  }
}

async function handleSendLegacy(request, response) {
  if (requireEnabled(response)) return;
  let body = {};
  try {
    body = await readJson(request);
  } catch {
    return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
  }
  const connectionId = typeof body.connectionId === "string" ? body.connectionId.trim() : "";
  return handleSend(connectionId, body, response);
}

function legacyConnectionId(response) {
  const connectionId = config.connectionId;
  if (!isConnectionId(connectionId)) {
    sendJson(response, 400, {
      error: "Use /connections/<id>/<ação>: WHATSAPP_CONNECTION_ID não está configurado neste serviço.",
      code: "legacy_connection_not_configured",
    });
    return null;
  }
  return connectionId;
}

function startHttpServer() {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url || "/", "http://localhost").pathname;

    // Liveness probe without secrets: aggregate counters only.
    if (request.method === "GET" && path === "/health") {
      return sendJson(response, 200, runtime.health());
    }

    if (!authorized(request)) return sendJson(response, 401, { error: "unauthorized", code: "unauthorized" });

    if (request.method === "GET" && (path === "/connections" || path === "/connections/")) {
      return sendJson(response, 200, {
        multiSession: config.multiSession,
        configuredConnectionId: config.connectionId,
        connections: await runtime.listStatus(),
      });
    }

    const scoped = parseConnectionPath(path);
    if (scoped) {
      if (!scoped.action) return sendJson(response, 404, { error: "not_found", code: "not_found" });
      if (scoped.action === "pairing" && request.method === "POST") return handlePairing(scoped.connectionId, request, response);
      if (scoped.action === "status" && request.method === "GET") return handleStatus(scoped.connectionId, response);
      if (scoped.action === "reconnect" && request.method === "POST") return handleReconnect(scoped.connectionId, response);
      if (scoped.action === "disconnect" && request.method === "POST") return handleDisconnect(scoped.connectionId, response);
      if (scoped.action === "reset" && request.method === "POST") return handleReset(scoped.connectionId, request, response);
      if (scoped.action === "delete-registration" && request.method === "DELETE") return handleDeleteRegistration(scoped.connectionId, request, response);
      if (scoped.action === "send" && request.method === "POST") {
        let body = {};
        try {
          body = await readJson(request);
        } catch {
          return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
        }
        return handleSend(scoped.connectionId, body, response);
      }
      return sendJson(response, 405, { error: "method_not_allowed", code: "method_not_allowed" });
    }

    // Contrato de envio legado da produção: POST /send com connectionId no corpo.
    if (request.method === "POST" && path === "/send") {
      return handleSendLegacy(request, response);
    }

    const legacyAction = legacyActionForPath(path);
    if (legacyAction) {
      const connectionId = legacyConnectionId(response);
      if (!connectionId) return;
      if (legacyAction === "pairing" && request.method === "POST") return handlePairing(connectionId, request, response);
      if (legacyAction === "status" && request.method === "GET") return handleStatus(connectionId, response);
      if (legacyAction === "reconnect" && request.method === "POST") return handleReconnect(connectionId, response);
      if (legacyAction === "disconnect" && request.method === "POST") return handleDisconnect(connectionId, response);
      if (legacyAction === "reset" && request.method === "POST") return handleReset(connectionId, request, response);
      return sendJson(response, 405, { error: "method_not_allowed", code: "method_not_allowed" });
    }

    return sendJson(response, 404, { error: "not_found", code: "not_found" });
  });

  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  const port = Number(process.env.PORT || 8080);
  server.listen(port, "0.0.0.0", () => logger.info(`WhatsApp control API listening on port ${port}.`));
  server.on("error", () => logger.error("WhatsApp control API failed."));
  return server;
}

async function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down WhatsApp connector.`);
  try {
    await runtime.shutdown();
    // Persist the current state for sessions that were connected, so the
    // dashboard does not claim "connected" while the service is down.
    for (const session of runtime.sessions.values()) {
      if (!session.disabled) await session.setStatus("disconnected");
    }
  } catch {
    logger.error("Shutdown cleanup failed.");
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

startHttpServer();
if (config.enabled) {
  runtime.init().catch((error) => {
    logger.error("WhatsApp connector failed to start.", { message: error?.message ?? null });
  });
} else {
  logger.warn("WhatsApp connector parked: WHATSAPP_CONNECT_ENABLED is not true.");
}
