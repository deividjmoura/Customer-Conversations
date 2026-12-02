import { createServer } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { loadConfig } from "./config.js";
import { normalizeBaileysMessage } from "./normalize.js";
import { createSupabaseRpc } from "./supabase.js";
import {
  shouldReconnect,
  resolveCloseStatus,
  buildIdentityDecision,
  reconnectDelayMs,
  canStartConnection,
  settleInBatches,
  identityIsVerified,
  shouldResetUnregisteredAuth,
  requiresResetConfirmation,
} from "./lifecycle.js";
import { ownerIdentityMatchesPhone } from "./identity.js";
import { matchesBearerToken, promiseWithTimeout } from "./http-helpers.js";
import { createMultiSessionRuntime } from "./multi-session-runtime.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
let reconnectTimer = null;
let pairingTimer = null;
let stopping = false;
let connecting = false;
let activeSocket = null;
let socketPairingReady = false;
let identityRejected = false;
let sessionRegistered = false;
let activeAuthState = null;
let lastCloseCode = null;
let pairingCodeState = null;
let authResetInProgress = false;
let reconnectAttempts = 0;
const PAIRING_CODE_COOLDOWN_MS = 45_000;
const PAIRING_CODE_TTL_MS = 60_000;
const metrics = {
  reconnects: 0,
  ingestionSucceeded: 0,
  ingestionFailed: 0,
  ingestionSkipped: 0,
  historyBatches: 0,
  historyMessagesReceived: 0,
  liveBatches: 0,
  liveMessagesReceived: 0,
  liveNotifyBatches: 0,
  liveAppendBatches: 0,
  liveFromMeMessages: 0,
  liveInboundMessages: 0,
  liveRequestIdBatches: 0,
  lastUpsertAt: null,
  lastUpsertType: null,
  lastUpsertCount: 0,
  lastUpsertFromMeCount: 0,
  lastUpsertRequestId: false,
  lastUpsertJidKinds: [],
  lastIngestionAt: null,
  lastConnectedAt: null,
};

function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 2048) throw new Error("request_too_large");
  }
  return body ? JSON.parse(body) : {};
}

function authorized(request) {
  return matchesBearerToken(request.headers.authorization, config.pairingToken);
}

function clearPairingCode() {
  pairingCodeState = null;
  clearTimeout(pairingTimer);
}

async function clearAuthDirectory() {
  await rm(config.authDir, { recursive: true, force: true });
  await mkdir(config.authDir, { recursive: true });
}

async function waitForPairingSocket(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (activeSocket?.requestPairingCode && socketPairingReady) return activeSocket;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return null;
}

async function resetUnregisteredAuthAndReconnect() {
  if (authResetInProgress || stopping || sessionRegistered || activeAuthState?.creds?.registered === true) return false;
  authResetInProgress = true;
  const previousSocket = activeSocket;
  activeSocket = null;
  socketPairingReady = false;
  activeAuthState = null;
  sessionRegistered = false;
  clearPairingCode();
  reconnectAttempts = 0;
  try {
    try { previousSocket?.end(new Error("Resetting incomplete WhatsApp pairing state")); } catch {}
    await clearAuthDirectory();
    try { await supabase?.setStatus("pending"); } catch { console.error("Could not update connection status."); }
  } catch {
    console.error("Could not reset incomplete WhatsApp authentication state.");
    return false;
  } finally {
    authResetInProgress = false;
  }
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    void connect().catch(() => {
      console.error("Clean WhatsApp reconnect failed.");
      scheduleReconnect();
    });
  }, 250);
  return true;
}

async function resetAuthManually(confirm = false) {
  const registered = Boolean(activeAuthState?.creds?.registered || sessionRegistered);
  const connected = Boolean(activeSocket?.user);
  if (requiresResetConfirmation({ registered, connected, confirm })) return false;

  const previousSocket = activeSocket;
  activeSocket = null;
  socketPairingReady = false;
  activeAuthState = null;
  sessionRegistered = false;
  identityRejected = false;
  reconnectAttempts = 0;
  metrics.reconnects = 0;
  lastCloseCode = null;
  clearPairingCode();
  clearTimeout(reconnectTimer);
  try {
    try { previousSocket?.end(new Error("Manual WhatsApp authentication reset")); } catch {}
    await clearAuthDirectory();
    await supabase?.setStatus("pending");
  } catch {
    console.error("Manual WhatsApp authentication reset failed.");
    throw new Error("auth_reset_failed");
  }
  void connect().catch(() => {
    console.error("WhatsApp reconnect after manual reset failed.");
    scheduleReconnect();
  });
  return true;
}

function startHttpServer() {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url || "/", "http://localhost").pathname;
    if (request.method === "GET" && path === "/health") {
      return sendJson(response, 200, {
        ok: true,
        reconnects: metrics.reconnects,
        reconnectAttempts,
        ingestionSucceeded: metrics.ingestionSucceeded,
        ingestionFailed: metrics.ingestionFailed,
        ingestionSkipped: metrics.ingestionSkipped,
        historyBatches: metrics.historyBatches,
        historyMessagesReceived: metrics.historyMessagesReceived,
        liveBatches: metrics.liveBatches,
        liveMessagesReceived: metrics.liveMessagesReceived,
        liveNotifyBatches: metrics.liveNotifyBatches,
        liveAppendBatches: metrics.liveAppendBatches,
        liveFromMeMessages: metrics.liveFromMeMessages,
        liveInboundMessages: metrics.liveInboundMessages,
        liveRequestIdBatches: metrics.liveRequestIdBatches,
        lastUpsertAt: metrics.lastUpsertAt,
        lastUpsertType: metrics.lastUpsertType,
        lastUpsertCount: metrics.lastUpsertCount,
        lastUpsertFromMeCount: metrics.lastUpsertFromMeCount,
        lastUpsertRequestId: metrics.lastUpsertRequestId,
        lastUpsertJidKinds: metrics.lastUpsertJidKinds,
        lastIngestionAt: metrics.lastIngestionAt,
        lastConnectedAt: metrics.lastConnectedAt,
        lastCloseCode,
      });
    }
    if (!authorized(request)) return sendJson(response, 401, { error: "unauthorized" });

    if (request.method === "POST" && path === "/reconnect") {
      if (connecting || activeSocket) return sendJson(response, 409, { error: "connection_already_active" });
      identityRejected = false;
      reconnectAttempts = 0;
      void connect().catch(() => {
        console.error("Manual WhatsApp reconnect failed.");
        scheduleReconnect();
      });
      return sendJson(response, 202, { accepted: true });
    }
    if (request.method === "GET" && path === "/status") {
      const now = Date.now();
      return sendJson(response, 200, {
        connected: Boolean(activeSocket?.user),
        registered: Boolean(activeAuthState?.creds?.registered || sessionRegistered),
        ready: Boolean(activeSocket && !sessionRegistered),
        lastCloseCode,
        reconnectAttempts,
        pairingPending: Boolean(pairingCodeState && pairingCodeState.expiresAt > now),
      });
    }

    if (request.method === "POST" && path === "/reset") {
      let body = {};
      try { body = await readJson(request); } catch { return sendJson(response, 400, { error: "Corpo da solicitação inválido." }); }
      if (connecting || authResetInProgress) {
        return sendJson(response, 409, { error: "O serviço está iniciando ou reiniciando. Tente novamente em alguns segundos." });
      }
      const registered = Boolean(activeAuthState?.creds?.registered || sessionRegistered);
      const connected = Boolean(activeSocket?.user);
      if (requiresResetConfirmation({ registered, connected, confirm: body.confirm === true })) {
        return sendJson(response, 409, { error: "A sessão WhatsApp está registrada e conectada. Envie confirm:true para autorizar o reset." });
      }
      try {
        await resetAuthManually(body.confirm === true);
        return sendJson(response, 202, { accepted: true, message: "Estado de autenticação reiniciado; conexão limpa iniciada." });
      } catch {
        return sendJson(response, 500, { error: "Não foi possível reiniciar o estado de autenticação." });
      }
    }

    if (request.method === "POST" && path === "/pairing") {
      try {
        const body = await readJson(request);
        const phone = String(body.phone || "").replace(/\D/g, "");
        if (!/^\d{10,15}$/.test(phone)) {
          return sendJson(response, 400, { error: "Informe um telefone válido com DDD e código do país." });
        }
        if (sessionRegistered || activeAuthState?.creds?.registered) {
          return sendJson(response, 409, { error: "Este serviço já possui uma sessão WhatsApp registrada." });
        }

        const configuredPhone = await supabase.getConfiguredPhone();
        if (!ownerIdentityMatchesPhone([`${phone}@s.whatsapp.net`], configuredPhone)) {
          return sendJson(response, 400, { error: "O telefone informado não corresponde ao número configurado para esta conexão." });
        }

        const now = Date.now();
        if (pairingCodeState?.phone === phone &&
            pairingCodeState.expiresAt > now &&
            now - pairingCodeState.generatedAt < PAIRING_CODE_COOLDOWN_MS) {
          return sendJson(response, 200, {
            code: pairingCodeState.code,
            expiresInSeconds: Math.max(1, Math.ceil((pairingCodeState.expiresAt - now) / 1000)),
          });
        }

        let socket = activeSocket?.requestPairingCode && socketPairingReady
          ? activeSocket
          : await waitForPairingSocket(10_000);
        if (!socket) {
          return sendJson(response, 503, { error: "O serviço WhatsApp ainda está reconectando. Aguarde alguns segundos e tente novamente." });
        }

        if (activeAuthState?.creds?.registered !== true && activeAuthState?.creds?.me) {
          const reset = await resetUnregisteredAuthAndReconnect();
          if (!reset) return sendJson(response, 503, { error: "Não foi possível limpar a tentativa de pareamento anterior. Use POST /reset para recuperação manual." });
          socket = await waitForPairingSocket(10_000);
          if (!socket) return sendJson(response, 503, { error: "A conexão limpa ainda está iniciando. Tente novamente em alguns segundos." });
        }

        const code = await promiseWithTimeout(socket.requestPairingCode(phone), 15_000);
        const generatedAt = Date.now();
        const expiresAt = generatedAt + PAIRING_CODE_TTL_MS;
        pairingCodeState = { phone, code, generatedAt, expiresAt };
        return sendJson(response, 200, { code, expiresInSeconds: Math.ceil(PAIRING_CODE_TTL_MS / 1000) });
      } catch {
        console.warn("WhatsApp pairing request failed or timed out.");
        return sendJson(response, 502, { error: "Não foi possível gerar o código de pareamento agora. Tente novamente." });
      }
    }

    return sendJson(response, 404, { error: "not_found" });
  });

  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  const port = Number(process.env.PORT || 8080);
  server.listen(port, "0.0.0.0", () => console.log(`WhatsApp control API listening on port ${port}.`));
  server.on("error", () => console.error("WhatsApp control API failed."));
}

function scheduleReconnect() {
  if (!shouldReconnect({
    loggedOut: false,
    identityRejected,
    stopping,
    attempts: reconnectAttempts,
  })) {
    if (!stopping && !identityRejected) {
      console.error("WhatsApp reconnect limit reached; manual or scheduled restart required.");
      void supabase?.setStatus("error").catch(() => console.error("Could not update connection status."));
    }
    return;
  }

  reconnectAttempts += 1;
  metrics.reconnects += 1;
  const delay = reconnectDelayMs(reconnectAttempts);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    void connect().catch(async () => {
      console.error("WhatsApp reconnect attempt failed.");
      try { await supabase?.setStatus("error"); } catch { console.error("Could not update connection status."); }
      scheduleReconnect();
    });
  }, delay);
}

async function connect() {
  if (!canStartConnection({ connecting, stopping })) return;
  connecting = true;
  try {
    clearTimeout(reconnectTimer);
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    sessionRegistered = Boolean(state.creds.registered);

    if (activeSocket) {
      const previousSocket = activeSocket;
      activeSocket = null;
      socketPairingReady = false;
      try { previousSocket.end(new Error("Replacing stale WhatsApp socket")); } catch {}
    }

    // HTTP 405 can indicate that WhatsApp Web rejected the bundled client version.
    // Keep startup resilient: use the latest supported version when reachable,
    // otherwise let Baileys use its bundled version.
    let waVersion;
    try {
      const latest = await fetchLatestBaileysVersion();
      if (Array.isArray(latest?.version)) waVersion = latest.version;
      if (latest?.error || !waVersion) {
        console.warn("Could not resolve latest WhatsApp Web version; using bundled version.");
      }
    } catch {
      console.warn("Could not fetch latest WhatsApp Web version; using bundled version.");
    }

    const socket = makeWASocket({
      ...(waVersion ? { version: waVersion } : {}),
      auth: state,
      logger,
      // Prefer a standard Chrome fingerprint on Ubuntu. Custom names have
      // historically caused pairing friction on some accounts.
      // Desktop identity is required for WhatsApp to offer the full chat archive.
      browser: Browsers.ubuntu("Desktop"),
      connectTimeoutMs: 60_000,
      keepAliveIntervalMs: 30_000,
      // Import the existing chat archive after the already-paired session reconnects.
      // Messages are persisted in batches; media binaries are not downloaded.
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      markOnlineOnConnect: false,
      emitOwnEvents: true,
    });
    activeSocket = socket;
    socketPairingReady = false;
    activeAuthState = state;
    connecting = false;

    socket.ev.on("creds.update", async () => {
      sessionRegistered = Boolean(state.creds.registered);
      try { await saveCreds(); } catch { console.error("WhatsApp credential persistence failed."); }
    });

    socket.ev.on("connection.update", async ({ connection, qr, lastDisconnect }) => {
      // Pairing-code requests must wait until Baileys has completed its initial
      // handshake and emitted a connecting/QR update. Socket existence alone
      // does not mean WhatsApp is ready to accept requestPairingCode().
      if (connection === "connecting" || qr) socketPairingReady = true;
      if (connection === "open") {
        clearTimeout(pairingTimer);
        try {
          const configuredPhone = await supabase.getConfiguredPhone();
          const authenticatedJids = [socket.user?.id, socket.user?.lid].filter(Boolean);
          const decision = buildIdentityDecision({ jids: authenticatedJids, configuredPhone });
          if (!decision.verified) {
            identityRejected = decision.reason === "identity_mismatch";
            if (identityRejected) {
              console.error("WhatsApp session rejected: authenticated account does not match configured connection.");
              try { await supabase.setStatus("error"); } catch { console.error("Could not update connection status."); }
              socket.end(new Error("WhatsApp account identity mismatch"));
            } else {
              console.error("WhatsApp identity unavailable; connection will retry.");
              socket.end(new Error("WhatsApp identity unavailable"));
            }
            return;
          }
          if (identityIsVerified(decision)) identityRejected = false;
          reconnectAttempts = 0;
          metrics.lastConnectedAt = new Date().toISOString();
          console.log("WhatsApp session connected and identity verified.");
          await supabase.setStatus("connected");
        } catch {
          console.error("Could not verify WhatsApp connection identity.");
          socket.end(new Error("WhatsApp identity verification failed"));
        }
      }

      if (connection === "close") {
        if (socket !== activeSocket) return;
        clearTimeout(pairingTimer);
        activeSocket = null;
        socketPairingReady = false;
        sessionRegistered = Boolean(state.creds.registered);
        const status = lastDisconnect?.error?.output?.statusCode;
        lastCloseCode = Number.isInteger(status) ? status : null;
        const loggedOut = status === DisconnectReason.loggedOut;
        clearPairingCode();
        console.error("WhatsApp connection closed:", status ?? "unknown");

        // Pairing may persist partial creds.me before the user enters the code.
        // Also reset on 516 (common on some Business accounts right after pair-success).
        // Never erase a registered session automatically.
        if (shouldResetUnregisteredAuth({ registered: state.creds.registered, statusCode: status })) {
          console.warn("Unregistered WhatsApp pairing state expired or rejected; resetting auth data.", { statusCode: status });
          await resetUnregisteredAuthAndReconnect();
          return;
        }

        try {
          await supabase.setStatus(resolveCloseStatus({ loggedOut, identityRejected }));
        } catch {
          console.error("Could not update connection status.");
        }
        if (shouldReconnect({ loggedOut, identityRejected, stopping, attempts: reconnectAttempts })) {
          scheduleReconnect();
        } else if (!stopping && !identityRejected && !loggedOut) {
          console.error("WhatsApp reconnect limit reached; manual or scheduled restart required.");
          try { await supabase.setStatus("error"); } catch { console.error("Could not update connection status."); }
        }
      }
    });

    async function ingestMessages(messages, source) {
      if (!supabase || !Array.isArray(messages) || messages.length === 0) return;
      const events = [];
      const lidMapping = socket.signalRepository?.lidMapping;
      for (const message of messages) {
        try {
          let candidate = message;
          const key = message?.key;
          const remoteJid = typeof key?.remoteJid === "string" ? key.remoteJid : "";
          const remoteJidAlt = typeof key?.remoteJidAlt === "string" ? key.remoteJidAlt : "";

          // Baileys v7 may deliver a direct conversation using only its LID.
          // Resolve it through the session's own mapping store instead of
          // dropping a valid customer message because remoteJidAlt is absent.
          if (remoteJid.endsWith("@lid") && !remoteJidAlt && lidMapping?.getPNForLID) {
            try {
              const phoneJid = await lidMapping.getPNForLID(remoteJid);
              if (typeof phoneJid === "string" && phoneJid.endsWith("@s.whatsapp.net")) {
                candidate = { ...message, key: { ...key, remoteJidAlt: phoneJid } };
              }
            } catch {
              console.warn("Inbound LID-to-phone lookup failed.");
            }
          }

          const event = normalizeBaileysMessage(candidate);
          if (event) events.push(event);
          else metrics.ingestionSkipped += 1;
        } catch {
          metrics.ingestionFailed += 1;
          console.warn(`Inbound ${source} message normalization failed.`);
        }
      }
      const outcomes = await settleInBatches(events, event => supabase.ingest(event), 5);
      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") metrics.ingestionSucceeded += 1;
        else {
          metrics.ingestionFailed += 1;
          console.warn(`Inbound ${source} message persistence failed.`);
        }
      }
      if (messages.length) metrics.lastIngestionAt = new Date().toISOString();
      if (events.length) {
        console.log(`WhatsApp ${source} ingestion batch processed.`, {
          received: messages.length,
          eligible: events.length,
          succeeded: outcomes.filter(item => item.status === "fulfilled").length,
          failed: outcomes.filter(item => item.status === "rejected").length,
        });
      }
    }

    // History arrives separately from live messages. This handles the initial
    // incremental sync without requesting the potentially large full archive.
    socket.ev.on("messaging-history.set", async ({ messages, syncType, isLatest, progress }) => {
      if (!supabase) return;
      metrics.historyBatches += 1;
      metrics.historyMessagesReceived += Array.isArray(messages) ? messages.length : 0;
      console.log("WhatsApp history sync received.", {
        messages: Array.isArray(messages) ? messages.length : 0,
        syncType: syncType ?? null,
        isLatest: isLatest ?? null,
        progress: progress ?? null,
      });
      await ingestMessages(messages, "history");
    });

    socket.ev.on("messages.upsert", async ({ messages, type, requestId }) => {
      const batch = Array.isArray(messages) ? messages : [];
      const fromMeCount = batch.filter(message => message?.key?.fromMe === true).length;
      const jidKinds = [...new Set(batch.map(message => {
        const jid = typeof message?.key?.remoteJid === "string" ? message.key.remoteJid : "";
        if (jid.endsWith("@s.whatsapp.net")) return "phone";
        if (jid.endsWith("@lid")) return "lid";
        if (jid.endsWith("@g.us")) return "group";
        if (jid === "status@broadcast") return "status";
        return jid ? "other" : "missing";
      }))].sort();
      metrics.liveBatches += 1;
      metrics.liveMessagesReceived += batch.length;
      if (type === "notify") metrics.liveNotifyBatches += 1;
      if (type === "append") metrics.liveAppendBatches += 1;
      metrics.liveFromMeMessages += fromMeCount;
      metrics.liveInboundMessages += batch.length - fromMeCount;
      if (requestId) metrics.liveRequestIdBatches += 1;
      metrics.lastUpsertAt = new Date().toISOString();
      metrics.lastUpsertType = type ?? null;
      metrics.lastUpsertCount = batch.length;
      metrics.lastUpsertFromMeCount = fromMeCount;
      metrics.lastUpsertRequestId = Boolean(requestId);
      metrics.lastUpsertJidKinds = jidKinds;
      console.log("WhatsApp live message event received.", {
        type: type ?? null,
        count: Array.isArray(messages) ? messages.length : 0,
        hasRequestId: Boolean(requestId),
      });
      // Baileys documents requestId upserts as phone-requested placeholder
      // resends. Drop them to avoid treating history placeholders as new chats.
      if (requestId || !["notify", "append"].includes(type)) return;
      await ingestMessages(messages, "live");
    });
  } catch (error) {
    connecting = false;
    clearTimeout(pairingTimer);
    throw error;
  }
}

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  clearTimeout(reconnectTimer);
  clearTimeout(pairingTimer);
  console.log(`Received ${signal}; shutting down WhatsApp connector.`);
  try {
    activeSocket?.end(undefined);
    if (supabase) await supabase.setStatus("disconnected");
  } catch {
    console.error("Shutdown cleanup failed.");
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

if (config.enabled && process.env.WHATSAPP_MULTI_ACCOUNT_ENABLED === "true") {
  const runtime = createMultiSessionRuntime({ config, supabase });
  process.on("SIGTERM", () => void runtime.shutdown("SIGTERM"));
  process.on("SIGINT", () => void runtime.shutdown("SIGINT"));
  runtime.start().catch(() => {
    console.error("WhatsApp multi-session runtime failed to start.");
    process.exitCode = 1;
  });
} else {
  startHttpServer();
  if (config.enabled) {
    connect().catch(async () => {
      console.error("WhatsApp connector failed to start.");
      try { await supabase.setStatus("error"); } catch {}
      scheduleReconnect();
    });
  } else {
    console.log("WhatsApp connector parked: WHATSAPP_CONNECT_ENABLED is not true.");
  }
}
