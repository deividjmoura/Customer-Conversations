// Camada HTTP de controle do serviço Baileys, extraída de index.js sem
// mudança de comportamento para permitir testes de integração reais
// (servidor HTTP autêntico + runtime substituível). index.js permanece o
// processo: configuração por ambiente, runtime real, shutdown e init().
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { matchesBearerToken } from "./http-helpers.js";
import {
  isConnectionId,
  legacyActionForPath,
  normalizePairingPhone,
  pairingErrorPayload,
  parseConnectionPath,
} from "./multi-session-helpers.js";

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

function resolveRequestId(request) {
  const header = request?.headers?.["x-request-id"];
  const candidate = Array.isArray(header) ? header[0] : header;
  if (typeof candidate === "string" && SAFE_REQUEST_ID.test(candidate.trim())) {
    return candidate.trim();
  }
  return randomUUID();
}

function sendJson(response, status, payload, requestId = null) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  const effectiveRequestId = requestId ?? response?.req?._requestId ?? null;
  if (effectiveRequestId) headers["x-request-id"] = effectiveRequestId;
  response.writeHead(status, headers);
  response.end(JSON.stringify(payload));
}

const MAX_JSON_BODY_BYTES = 32 * 1024;
const MAX_MEDIA_JSON_BODY_BYTES = 36 * 1024 * 1024;

async function readJson(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > maxBytes) throw new Error("request_too_large");
    chunks.push(buf);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  return body ? JSON.parse(body) : {};
}

/**
 * Fábrica do listener HTTP. `config` precisa expor `enabled`, `pairingToken`
 * e `connectionId` (mesmos campos de loadConfig()). `runtime` é a instância
 * real (MultiSessionRuntime) ou um substituto com o mesmo contrato — usado
 * pelos testes de integração da fronteira web ↔ serviço.
 */
export function createWhatsAppApp({ config, runtime, logger }) {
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
    if (status >= 500) {
      // Pino recebe primeiro o objeto estruturado e depois a mensagem; a ordem
      // inversa descartava o contexto (connectionId/action/code) e escondia a
      // camada real das falhas de purga, prejudicando a rastreabilidade.
      logger.warn(
        { ...context, code: payload.code, failedLayer: payload.failedLayer ?? null },
        "WhatsApp operation failed.",
      );
    }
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
    const forceReset = body?.forceReset === true;
    try {
      const result = forceReset
        ? await runtime.requestPairing(connectionId, normalized.phone, { forceReset: true })
        : await runtime.requestPairing(connectionId, normalized.phone);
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

  /**
   * Exclusão definitiva (POST /connections/<id>/purge).
   * Corpo: { expectedPhone: "+55...", confirm: true }. O runtime só purga
   * conexões marcadas por um administrador no banco; sucesso (200) só quando
   * TODAS as camadas foram verificadas. Falhas parciais devolvem o relatório
   * por camada com `complete: false` e `retryable: true`.
   */
  async function handlePurge(connectionId, request, response) {
    if (requireEnabled(response)) return;
    let body = {};
    try {
      body = await readJson(request);
    } catch {
      return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
    }
    if (body?.confirm !== true) {
      return sendJson(response, 400, { error: "Confirmação explícita ausente.", code: "purge_confirmation_required" });
    }
    const expectedPhone = typeof body.expectedPhone === "string" ? body.expectedPhone.trim() : "";
    if (!expectedPhone) return sendJson(response, 400, { error: "Confirme o telefone exato antes de excluir.", code: "invalid_phone_confirmation" });
    try {
      const result = await runtime.purgeConnection(connectionId, expectedPhone);
      return sendJson(response, 200, result);
    } catch (error) {
      return failed(response, error, { connectionId, action: "purge" });
    }
  }

  function handleOrganizationPurgeAvailability(organizationId, response) {
    if (requireEnabled(response)) return;
    return sendJson(response, 200, { available: true, organizationPurge: true, organizationId });
  }

  async function handleOrganizationPurge(organizationId, request, response) {
    if (requireEnabled(response)) return;
    let body = {};
    try {
      body = await readJson(request, 1024 * 1024);
    } catch {
      return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
    }
    if (body?.confirm !== true || !Array.isArray(body.connections)) {
      return sendJson(response, 400, { error: "Confirmação explícita e lista de conexões são obrigatórias.", code: "organization_purge_confirmation_required" });
    }
    try {
      const result = await runtime.purgeOrganizationConnections(organizationId, body.connections);
      return sendJson(response, result?.complete === true ? 200 : 502, result);
    } catch (error) {
      return failed(response, error, { organizationId, action: "organization-purge" });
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
   *   { connectionId: UUID, target: { type, jid, phone? }, text: "Mensagem" }
   * Destino tipado: `phone` (individual legado) ou `target` (individual |
   * group | broadcast). Resposta de sucesso: { accepted: true, messageId }.
   * A mensagem é persistida (direction outbound, source live) ANTES do aceite;
   * falhas de envio/persistência viram respostas de erro específicas.
   */
  async function handleSend(connectionId, body, response) {
    if (requireEnabled(response)) return;
    try {
      const hasSendOptions = Boolean(
        body?.requestId !== undefined || body?.isForwarded === true || body?.forwardedFromMessageId,
      );
      // Destino tipado explícito (group/broadcast) ou telefone individual.
      const target = body?.target !== undefined ? body.target : undefined;
      const result = hasSendOptions || target !== undefined
        ? await runtime.send(connectionId, body?.phone, body?.text, {
            requestId: body?.requestId,
            isForwarded: body?.isForwarded === true,
            forwardedFromMessageId: body?.forwardedFromMessageId ?? null,
            ...(target !== undefined ? { target } : {}),
          })
        : await runtime.send(connectionId, body?.phone, body?.text);
      return sendJson(response, 200, {
        accepted: true,
        messageId: result.messageId,
        ...(result.duplicate === true ? { duplicate: true } : {}),
      });
    } catch (error) {
      return failed(response, error, { connectionId, action: "send" });
    }
  }

  async function handleReadMessages(connectionId, body, response) {
    // Envio de confirmações de leitura: melhor esforço, nunca bloqueia a
    // fila. Chaves inválidas são ignoradas individualmente.
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) {
      return sendJson(response, 200, { accepted: true, sent: 0, skipped: "empty" });
    }
    try {
      const result = typeof runtime.readMessages === "function"
        ? await runtime.readMessages(connectionId, messages)
        : { sent: 0, skipped: "not_supported" };
      return sendJson(response, 200, { accepted: true, ...result });
    } catch (error) {
      return failed(response, error, { connectionId, action: "read-messages" });
    }
  }

  async function handleSendMedia(connectionId, body, response) {
    if (requireEnabled(response)) return;
    try {
      const payload = {
        base64: body?.base64,
        mimeType: body?.mimeType,
        filename: body?.filename,
        caption: body?.caption,
        ptt: body?.ptt === true,
        requestId: body?.requestId,
        ...(body?.isGif === true ? { isGif: true } : {}),
        ...(body?.isForwarded === true ? { isForwarded: true } : {}),
        ...(body?.forwardedFromMessageId ? { forwardedFromMessageId: body.forwardedFromMessageId } : {}),
        ...(body?.target !== undefined ? { target: body.target } : {}),
      };
      const result = await runtime.sendMedia(connectionId, body?.phone, payload);
      return sendJson(response, 200, {
        accepted: true,
        messageId: result.messageId,
        mediaStored: result.mediaStored === true,
        ...(result.duplicate === true ? { duplicate: true } : {}),
      });
    } catch (error) {
      return failed(response, error, { connectionId, action: "send-media" });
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
        error: "Conexão legada não configurada neste deployment.",
        code: "legacy_connection_missing",
      });
      return null;
    }
    return connectionId;
  }

  return async function handle(request, response) {
    request._requestId = resolveRequestId(request);
    const path = new URL(request.url || "/", "http://localhost").pathname;

    // Liveness probe without secrets: minimal boolean status unless authenticated.
    if (request.method === "GET" && path === "/health") {
      const payload = authorized(request) || typeof runtime.publicHealth !== "function"
        ? runtime.health()
        : runtime.publicHealth();
      return sendJson(response, 200, payload, request._requestId);
    }

    // Readiness probe for orchestrators / rolling deploys (503 while draining or WAL degraded).
    if (request.method === "GET" && path === "/ready") {
      const readiness = typeof runtime.ready === "function"
        ? runtime.ready()
        : { ready: Boolean(runtime.health?.()?.ok !== false) };
      return sendJson(response, readiness.ready ? 200 : 503, readiness, request._requestId);
    }

    if (!authorized(request)) {
      return sendJson(response, 401, { error: "unauthorized", code: "unauthorized" }, request._requestId);
    }

    if (request.method === "GET" && path === "/diagnostics") {
      const payload = typeof runtime.diagnostics === "function" ? runtime.diagnostics() : runtime.health();
      return sendJson(response, 200, payload, request._requestId);
    }

    if (request.method === "POST" && path === "/journal/requeue") {
      let body = {};
      try {
        body = await readJson(request);
      } catch {
        return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" }, request._requestId);
      }
      if (!isConnectionId(body.connectionId)) {
        return sendJson(response, 400, { error: "Identificador de conexão inválido.", code: "invalid_connection_id" }, request._requestId);
      }
      const reason = typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : undefined;
      if (reason && !/^[a-z0-9_]{1,64}$/i.test(reason)) {
        return sendJson(response, 400, { error: "Motivo de quarentena inválido.", code: "invalid_quarantine_reason" }, request._requestId);
      }
      const limit = body.limit === undefined ? 25 : body.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        return sendJson(response, 400, { error: "Limite de reprocessamento inválido (1–100).", code: "invalid_requeue_limit" }, request._requestId);
      }
      if (typeof runtime.requeueQuarantinedJournal !== "function") {
        return sendJson(response, 503, { error: "Recuperação do journal indisponível.", code: "journal_requeue_unavailable" }, request._requestId);
      }
      const requeued = await runtime.requeueQuarantinedJournal({ connectionId: body.connectionId, reason, limit });
      return sendJson(response, 200, { connectionId: body.connectionId, reason: reason ?? null, limit, requeued }, request._requestId);
    }

    const organizationPurge = /^\/organizations\/([^/]+)\/purge\/?$/.exec(path);
    if (organizationPurge && (request.method === "GET" || request.method === "POST")) {
      if (!isConnectionId(organizationPurge[1])) {
        return sendJson(response, 400, { error: "Identificador de organização inválido.", code: "invalid_organization_id" });
      }
      if (request.method === "GET") return handleOrganizationPurgeAvailability(organizationPurge[1], response);
      return handleOrganizationPurge(organizationPurge[1], request, response);
    }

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
      if (scoped.action === "purge" && request.method === "POST") return handlePurge(scoped.connectionId, request, response);
      if (scoped.action === "send" && request.method === "POST") {
        let body = {};
        try {
          body = await readJson(request);
        } catch {
          return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
        }
        return handleSend(scoped.connectionId, body, response);
      }
      if (scoped.action === "send-media" && request.method === "POST") {
        let body = {};
        try {
          body = await readJson(request, MAX_MEDIA_JSON_BODY_BYTES);
        } catch (error) {
          const tooLarge = error?.message === "request_too_large";
          return sendJson(response, tooLarge ? 413 : 400, {
            error: tooLarge ? "Arquivo acima do limite permitido." : "Corpo da solicitação inválido.",
            code: tooLarge ? "request_too_large" : "invalid_body",
          });
        }
        return handleSendMedia(scoped.connectionId, body, response);
      }
      if (scoped.action === "read-messages" && request.method === "POST") {
        let body = {};
        try {
          body = await readJson(request);
        } catch {
          return sendJson(response, 400, { error: "Corpo da solicitação inválido.", code: "invalid_body" });
        }
        return handleReadMessages(scoped.connectionId, body, response);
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
  };
}

export function createWhatsAppServer({ config, runtime, logger }) {
  const server = createServer(createWhatsAppApp({ config, runtime, logger }));
  server.requestTimeout = 120_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  return server;
}
