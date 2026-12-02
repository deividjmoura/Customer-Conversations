import { createServer } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { normalizeBaileysMessage } from "./normalize.js";
import {
  buildIdentityDecision,
  identityIsVerified,
  reconnectDelayMs,
  resolveCloseStatus,
  settleInBatches,
  shouldReconnect,
} from "./lifecycle.js";
import { matchesBearerToken, promiseWithTimeout } from "./http-helpers.js";
import { ownerIdentityMatchesPhone } from "./identity.js";
import { isSafeConnectionId, normalizePairingPhone, resolveConnectionAuthDirectory } from "./multi-session-helpers.js";

const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const PAIRING_CODE_TTL_MS = 60_000;
const PAIRING_CODE_COOLDOWN_MS = 45_000;

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 20_000) throw new Error("request_too_large");
  }
  return body ? JSON.parse(body) : {};
}

export function createMultiSessionRuntime({
  config,
  supabase,
  dependencies = {},
  port = Number(process.env.PORT || 8080),
}) {
  const makeSocket = dependencies.makeWASocket || makeWASocket;
  const useAuthState = dependencies.useMultiFileAuthState || useMultiFileAuthState;
  const fetchVersion = dependencies.fetchLatestBaileysVersion || fetchLatestBaileysVersion;
  const makeServer = dependencies.createServer || createServer;
  const makeDirectory = dependencies.mkdir || mkdir;
  const removePath = dependencies.rm || rm;
  const browsers = dependencies.Browsers || Browsers;
  const disconnectReason = dependencies.DisconnectReason || DisconnectReason;
  const sessions = new Map();
  let stopping = false;
  let server;

  function authDirectory(connectionId) {
    // Preserve the original production credentials directory for the
    // connection already configured in Railway. New phones get isolated
    // sibling directories and can never overwrite the original session.
    return resolveConnectionAuthDirectory(config.authDir, config.connectionId, connectionId);
  }

  function getSession(connectionId) {
    return sessions.get(connectionId) || null;
  }

  function publicStatus(session) {
    return {
      id: session.id,
      phoneNumber: session.phoneNumber,
      accountType: session.accountType,
      status: session.status,
      connected: Boolean(session.socket?.user && session.identityVerified),
      registered: Boolean(session.authState?.creds?.registered),
      reconnectAttempts: session.reconnectAttempts,
      pairingPending: Boolean(session.pairingCode && session.pairingCode.expiresAt > Date.now()),
    };
  }

  async function persistStatus(session, status) {
    session.status = status;
    try {
      await supabase.setStatus(status, session.id);
    } catch {
      console.error("Could not update a WhatsApp connection status.");
    }
  }

  async function ingestMessages(session, messages, source) {
    if (!Array.isArray(messages) || messages.length === 0) return;
    const events = [];
    const lidMapping = session.socket?.signalRepository?.lidMapping;

    for (const message of messages) {
      try {
        let candidate = message;
        const key = message?.key;
        const remoteJid = typeof key?.remoteJid === "string" ? key.remoteJid : "";
        const remoteJidAlt = typeof key?.remoteJidAlt === "string" ? key.remoteJidAlt : "";
        if (remoteJid.endsWith("@lid") && !remoteJidAlt && lidMapping?.getPNForLID) {
          try {
            const phoneJid = await lidMapping.getPNForLID(remoteJid);
            if (typeof phoneJid === "string" && phoneJid.endsWith("@s.whatsapp.net")) {
              candidate = { ...message, key: { ...key, remoteJidAlt: phoneJid } };
            }
          } catch {
            console.warn("WhatsApp LID mapping lookup failed.");
          }
        }
        const event = normalizeBaileysMessage(candidate);
        if (event) events.push(event);
      } catch {
        session.metrics.ingestionFailed += 1;
      }
    }

    const outcomes = await settleInBatches(
      events,
      event => supabase.ingest(event, session.id),
      5,
    );
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") session.metrics.ingestionSucceeded += 1;
      else session.metrics.ingestionFailed += 1;
    }
    if (events.length) {
      console.log("WhatsApp connection ingestion batch processed.", {
        connectionId: session.id,
        source,
        received: messages.length,
        eligible: events.length,
        succeeded: outcomes.filter(item => item.status === "fulfilled").length,
        failed: outcomes.filter(item => item.status === "rejected").length,
      });
    }
  }

  function scheduleReconnect(session) {
    if (!shouldReconnect({
      loggedOut: session.loggedOut,
      identityRejected: session.identityRejected,
      stopping,
      attempts: session.reconnectAttempts,
    })) {
      if (!stopping && !session.loggedOut && !session.identityRejected) {
        void persistStatus(session, "error");
        console.error("WhatsApp connection reconnect limit reached.", { connectionId: session.id });
      }
      return;
    }

    session.reconnectAttempts += 1;
    const delay = reconnectDelayMs(session.reconnectAttempts);
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = setTimeout(() => {
      void connectSession(session).catch(() => {
        console.error("WhatsApp reconnection attempt failed.", { connectionId: session.id });
        scheduleReconnect(session);
      });
    }, delay);
  }

  async function connectSession(session) {
    if (stopping || session.connecting || session.socket) return;
    session.connecting = true;
    session.status = "pending";
    clearTimeout(session.reconnectTimer);
    try {
      await makeDirectory(session.authDir, { recursive: true });
      const { state, saveCreds } = await useAuthState(session.authDir);
      session.authState = state;
      session.loggedOut = false;

      let version;
      try {
        const latest = await fetchVersion();
        if (Array.isArray(latest?.version)) version = latest.version;
      } catch {
        console.warn("Could not resolve latest WhatsApp Web version; using Baileys bundled version.");
      }

      const socket = makeSocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: browsers.ubuntu("Desktop"),
        connectTimeoutMs: 60_000,
        keepAliveIntervalMs: 30_000,
        syncFullHistory: true,
        shouldSyncHistoryMessage: () => true,
        markOnlineOnConnect: false,
        emitOwnEvents: true,
      });
      session.socket = socket;
      session.pairingReady = false;
      session.identityVerified = false;
      session.status = state.creds.registered ? "disconnected" : "pending";
      session.connecting = false;

      socket.ev.on("creds.update", async () => {
        try { await saveCreds(); } catch {
          console.error("WhatsApp credentials could not be persisted.", { connectionId: session.id });
        }
      });

      socket.ev.on("connection.update", async ({ connection, qr, lastDisconnect }) => {
        if (socket !== session.socket) return;
        if (connection === "connecting" || qr) session.pairingReady = true;

        if (connection === "open") {
          try {
            const configuredPhone = await supabase.getConfiguredPhone(session.id);
            const jids = [socket.user?.id, socket.user?.lid].filter(Boolean);
            const decision = buildIdentityDecision({ jids, configuredPhone });
            if (!identityIsVerified(decision)) {
              session.identityRejected = decision.reason === "identity_mismatch";
              console.error("WhatsApp session identity verification failed.", {
                connectionId: session.id,
                reason: decision.reason,
              });
              await persistStatus(session, "error");
              socket.end(new Error("WhatsApp connection identity verification failed"));
              return;
            }
            session.identityRejected = false;
            session.identityVerified = true;
            session.loggedOut = false;
            session.reconnectAttempts = 0;
            await persistStatus(session, "connected");
            console.log("WhatsApp session connected and identity verified.", {
              connectionId: session.id,
            });
          } catch {
            console.error("Could not verify WhatsApp connection identity.", {
              connectionId: session.id,
            });
            socket.end(new Error("WhatsApp identity verification failed"));
          }
        }

        if (connection === "close") {
          if (socket !== session.socket) return;
          session.socket = null;
          session.pairingReady = false;
          session.pairingCode = null;
          const status = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = status === disconnectReason.loggedOut;
          session.loggedOut = loggedOut;
          session.identityVerified = false;
          await persistStatus(session, resolveCloseStatus({
            loggedOut,
            identityRejected: session.identityRejected,
          }));
          if (!loggedOut && !session.identityRejected) scheduleReconnect(session);
        }
      });

      socket.ev.on("messaging-history.set", async ({ messages }) => {
        await ingestMessages(session, messages, "history");
      });
      socket.ev.on("messages.upsert", async ({ messages, type, requestId }) => {
        const batch = Array.isArray(messages) ? messages : [];
        if (requestId) {
          // Phone-requested resends are placeholders, but a real message sent
          // by this account must still reach the database. The SQL ingestion
          // RPC deduplicates stable Baileys message IDs.
          const ownMessages = batch.filter(message => message?.key?.fromMe === true);
          if (ownMessages.length) await ingestMessages(session, ownMessages, "live-outbound");
          return;
        }
        if (!["notify", "append"].includes(type)) return;
        await ingestMessages(session, batch, "live");
      });
    } catch (error) {
      session.connecting = false;
      await persistStatus(session, "error");
      console.error("WhatsApp connection initialization failed.", {
        connectionId: session.id,
        error: error instanceof Error ? error.message : "unknown",
      });
      throw error;
    }
  }

  async function requestPairingCode(body) {
    const connectionId = body.connectionId;
    const phone = normalizePairingPhone(body.phone);
    if (!isSafeConnectionId(connectionId) || !/^\d{10,15}$/.test(phone)) {
      return { status: 400, body: { error: "Informe uma conexão e um telefone válidos." } };
    }

    const connections = await supabase.listConnections();
    const connection = Array.isArray(connections)
      ? connections.find(item => item.id === connectionId)
      : null;
    if (!connection) {
      return { status: 404, body: { error: "Conexão WhatsApp não encontrada no cadastro." } };
    }
    const configuredPhone = connection.phone_number;
    if (!ownerIdentityMatchesPhone([phone + "@s.whatsapp.net"], configuredPhone)) {
      return { status: 400, body: { error: "O telefone não corresponde ao cadastro desta conexão." } };
    }

    let session = getSession(connectionId);
    if (!session) {
      session = {
        id: connectionId,
        phoneNumber: configuredPhone,
        accountType: connection.account_type,
        authDir: authDirectory(connectionId),
        socket: null,
        authState: null,
        connecting: false,
        pairingReady: false,
        pairingCode: null,
        identityVerified: false,
        identityRejected: false,
        loggedOut: false,
        status: "pending",
        reconnectAttempts: 0,
        reconnectTimer: null,
        metrics: { ingestionSucceeded: 0, ingestionFailed: 0 },
      };
      sessions.set(connectionId, session);
      void connectSession(session).catch(() => scheduleReconnect(session));
    }
    if (session.authState?.creds?.registered) {
      return { status: 409, body: { error: "Esta conexão já possui uma sessão WhatsApp registrada." } };
    }

    const now = Date.now();
    if (session.pairingCode?.phone === phone &&
        session.pairingCode.expiresAt > now &&
        now - session.pairingCode.generatedAt < PAIRING_CODE_COOLDOWN_MS) {
      return {
        status: 200,
        body: {
          code: session.pairingCode.code,
          expiresInSeconds: Math.max(1, Math.ceil((session.pairingCode.expiresAt - now) / 1000)),
        },
      };
    }
    if (session.pairingInFlight) {
      return { status: 409, body: { error: "Já existe uma solicitação de pareamento em andamento para este telefone." } };
    }

    session.pairingInFlight = true;
    try {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && !(session.socket?.requestPairingCode && session.pairingReady)) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (!(session.socket?.requestPairingCode && session.pairingReady)) {
        return { status: 503, body: { error: "A conexão WhatsApp ainda está inicializando. Tente novamente em alguns segundos." } };
      }
      if (session.authState?.creds?.registered) {
        return { status: 409, body: { error: "Esta conexão já possui uma sessão WhatsApp registrada." } };
      }

      const code = await promiseWithTimeout(session.socket.requestPairingCode(phone), 15_000);
      const generatedAt = Date.now();
      session.pairingCode = {
        phone,
        code,
        generatedAt,
        expiresAt: generatedAt + PAIRING_CODE_TTL_MS,
      };
      return { status: 200, body: { code, expiresInSeconds: 60 } };
    } catch {
      console.warn("WhatsApp pairing code generation failed.", { connectionId });
      return { status: 502, body: { error: "Não foi possível gerar o código de pareamento agora." } };
    } finally {
      session.pairingInFlight = false;
    }
  }

  async function sendText(body) {
    const connectionId = body?.connectionId;
    const phone = normalizePairingPhone(body?.phone);
    const text = typeof body?.text === "string" ? body.text.replace(/\u0000/g, "").trim() : "";
    if (!isSafeConnectionId(connectionId) || !/^\d{10,15}$/.test(phone) || !text || text.length > 4096) {
      return { status: 400, body: { error: "Informe uma conexão, destinatário e mensagem válidos." } };
    }

    const session = getSession(connectionId);
    if (!session || !session.socket?.user || !session.identityVerified) {
      return { status: 409, body: { error: "A conta WhatsApp selecionada não está conectada e verificada." } };
    }

    try {
      const result = await promiseWithTimeout(
        session.socket.sendMessage(`${phone}@s.whatsapp.net`, { text }),
        30_000,
      );
      const messageId = typeof result?.key?.id === "string" ? result.key.id : null;
      if (!messageId) {
        return { status: 502, body: { error: "O WhatsApp não confirmou o identificador da mensagem enviada." } };
      }
      const normalized = normalizeBaileysMessage(result);
      if (!normalized) {
        return {
          status: 502,
          body: { error: "A mensagem pode ter sido enviada, mas não foi possível confirmar sua persistência. Confira a conversa antes de tentar novamente." },
        };
      }
      try {
        // Persist synchronously before reporting success. The messages.upsert
        // listener may also ingest this event; the database unique key makes
        // that duplicate delivery harmless.
        await supabase.ingest(normalized, session.id);
      } catch {
        console.warn("Outbound WhatsApp message persistence failed.", { connectionId });
        return {
          status: 502,
          body: { error: "A mensagem pode ter sido enviada, mas não foi possível confirmar sua gravação. Confira a conversa antes de tentar novamente." },
        };
      }
      return { status: 200, body: { accepted: true, messageId } };
    } catch {
      console.warn("WhatsApp outbound message request failed or timed out.", { connectionId });
      return {
        status: 502,
        body: { error: "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente." },
      };
    }
  }

  async function handleRequest(request, response) {
    const path = new URL(request.url || "/", "http://localhost").pathname;
    if (request.method === "GET" && path === "/health") {
      const list = [...sessions.values()];
      return sendJson(response, 200, {
        ok: true,
        connectionCount: list.length,
        connectedCount: list.filter(item => Boolean(item.socket?.user && item.identityVerified)).length,
      });
    }
    if (!matchesBearerToken(request.headers.authorization, config.pairingToken)) {
      return sendJson(response, 401, { error: "unauthorized" });
    }

    if (request.method === "GET" && path === "/status") {
      const connectionId = new URL(request.url || "/", "http://localhost").searchParams.get("connectionId");
      if (connectionId) {
        const session = getSession(connectionId);
        return session
          ? sendJson(response, 200, publicStatus(session))
          : sendJson(response, 404, { error: "connection_not_found" });
      }
      return sendJson(response, 200, [...sessions.values()].map(publicStatus));
    }

    let body;
    if (["POST"].includes(request.method)) {
      try { body = await readJson(request); } catch {
        return sendJson(response, 400, { error: "Corpo da solicitação inválido." });
      }
    }

    if (request.method === "POST" && path === "/pairing") {
      const result = await requestPairingCode(body || {});
      return sendJson(response, result.status, result.body);
    }

    if (request.method === "POST" && path === "/send") {
      const result = await sendText(body || {});
      return sendJson(response, result.status, result.body);
    }

    if (request.method === "POST" && path === "/reconnect") {
      const session = getSession(body?.connectionId);
      if (!session) return sendJson(response, 404, { error: "connection_not_found" });
      if (session.socket || session.connecting) return sendJson(response, 409, { error: "connection_already_active" });
      session.identityRejected = false;
      session.loggedOut = false;
      session.reconnectAttempts = 0;
      void connectSession(session).catch(() => scheduleReconnect(session));
      return sendJson(response, 202, { accepted: true });
    }

    if (request.method === "POST" && path === "/reset") {
      const session = getSession(body?.connectionId);
      if (!session) return sendJson(response, 404, { error: "connection_not_found" });
      const registered = Boolean(session.authState?.creds?.registered);
      if (registered && body?.confirm !== true) {
        return sendJson(response, 409, { error: "A sessão está registrada. Confirme explicitamente o reset para apagar as credenciais deste telefone." });
      }
      try {
        const oldSocket = session.socket;
        session.socket = null;
        clearTimeout(session.reconnectTimer);
        try { oldSocket?.end(new Error("Confirmed WhatsApp session reset")); } catch {}
        await removePath(session.authDir, { recursive: true, force: true });
        await makeDirectory(session.authDir, { recursive: true });
        session.authState = null;
        session.pairingCode = null;
        session.identityRejected = false;
        session.loggedOut = false;
        session.reconnectAttempts = 0;
        void connectSession(session).catch(() => scheduleReconnect(session));
        return sendJson(response, 202, { accepted: true });
      } catch {
        return sendJson(response, 500, { error: "Não foi possível reiniciar esta sessão." });
      }
    }

    return sendJson(response, 404, { error: "not_found" });
  }

  async function start() {
    const connections = await supabase.listConnections();
    if (!Array.isArray(connections)) throw new Error("Invalid WhatsApp connection inventory.");

    for (const connection of connections) {
      if (!isSafeConnectionId(connection.id)) continue;
      const session = {
        id: connection.id,
        phoneNumber: connection.phone_number,
        accountType: connection.account_type,
        authDir: authDirectory(connection.id),
        socket: null,
        authState: null,
        connecting: false,
        pairingReady: false,
        pairingCode: null,
        identityVerified: false,
        identityRejected: false,
        loggedOut: false,
        status: connection.connection_status || "pending",
        reconnectAttempts: 0,
        reconnectTimer: null,
        metrics: { ingestionSucceeded: 0, ingestionFailed: 0 },
      };
      sessions.set(session.id, session);
    }

    if (!sessions.has(config.connectionId)) {
      throw new Error("The configured legacy WhatsApp connection is missing from the database inventory.");
    }

    server = makeServer((request, response) => {
      void handleRequest(request, response).catch(() => {
        sendJson(response, 500, { error: "internal_error" });
      });
    });
    server.requestTimeout = 20_000;
    server.headersTimeout = 10_000;
    server.keepAliveTimeout = 5_000;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "0.0.0.0", resolve);
    });
    console.log("WhatsApp multi-session control API listening.", {
      connectionCount: sessions.size,
    });

    for (const session of sessions.values()) {
      try {
        await connectSession(session);
      } catch {
        scheduleReconnect(session);
      }
    }
    return server.address()?.port ?? port;
  }

  async function close() {
    if (stopping) return;
    stopping = true;
    for (const session of sessions.values()) {
      clearTimeout(session.reconnectTimer);
      try { session.socket?.end(undefined); } catch {}
      try { await supabase.setStatus("disconnected", session.id); } catch {}
    }
    if (server?.listening) {
      await new Promise(resolve => server.close(resolve));
    }
  }

  async function shutdown(signal) {
    if (stopping) return;
    console.log(`Received ${signal}; shutting down WhatsApp sessions.`);
    await close();
    process.exit(0);
  }

  return { start, shutdown, close };
}
