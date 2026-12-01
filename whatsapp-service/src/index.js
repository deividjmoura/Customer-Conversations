import { createServer } from "node:http";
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
} from "./lifecycle.js";
import { ownerIdentityMatchesPhone } from "./identity.js";
import { matchesBearerToken, promiseWithTimeout } from "./http-helpers.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
let reconnectTimer = null;
let pairingTimer = null;
let stopping = false;
let connecting = false;
let activeSocket = null;
let identityRejected = false;
let sessionRegistered = false;
let reconnectAttempts = 0;
const metrics = {
  reconnects: 0,
  ingestionSucceeded: 0,
  ingestionFailed: 0,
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
        lastConnectedAt: metrics.lastConnectedAt,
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
      return sendJson(response, 200, {
        connected: Boolean(activeSocket?.user),
        registered: sessionRegistered,
        ready: Boolean(activeSocket && !sessionRegistered),
        reconnectAttempts,
        reconnects: metrics.reconnects,
        ingestionSucceeded: metrics.ingestionSucceeded,
        ingestionFailed: metrics.ingestionFailed,
        lastConnectedAt: metrics.lastConnectedAt,
      });
    }

    if (request.method === "POST" && path === "/pairing") {
      try {
        const body = await readJson(request);
        const phone = String(body.phone || "").replace(/\D/g, "");
        if (!/^\d{10,15}$/.test(phone)) {
          return sendJson(response, 400, { error: "Informe um telefone válido com DDD e código do país." });
        }
        if (!activeSocket || !activeSocket.requestPairingCode) {
          return sendJson(response, 503, { error: "O serviço WhatsApp ainda está iniciando. Tente novamente em alguns segundos." });
        }
        if (sessionRegistered) {
          return sendJson(response, 409, { error: "Este serviço já possui uma sessão WhatsApp conectada." });
        }
        const configuredPhone = await supabase.getConfiguredPhone();
        if (!ownerIdentityMatchesPhone([`${phone}@s.whatsapp.net`], configuredPhone)) {
          return sendJson(response, 400, { error: "O telefone informado não corresponde ao número configurado para esta conexão." });
        }
        const code = await promiseWithTimeout(activeSocket.requestPairingCode(phone), 15_000);
        return sendJson(response, 200, { code });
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
  const port = Number(process.env.PORT || 3001);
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
      try { previousSocket.end(new Error("Replacing stale WhatsApp socket")); } catch {}
    }

    // WhatsApp can reject outdated Web client versions with HTTP 405.
    // Fetch Baileys' current supported version; the helper returns its bundled
    // version when the lookup fails, so startup remains available offline.
    const latest = await fetchLatestBaileysVersion();
    const waVersion = Array.isArray(latest?.version) ? latest.version : undefined;
    if (latest?.error) {
      console.warn("Could not fetch latest WhatsApp Web version; using bundled version.");
    }

    const socket = makeWASocket({
      ...(waVersion ? { version: waVersion } : {}),
      auth: state,
      logger,
      browser: Browsers.ubuntu("Customer Conversations"),
      connectTimeoutMs: 60_000,
      keepAliveIntervalMs: 30_000,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: false,
      emitOwnEvents: true,
    });
    activeSocket = socket;
    connecting = false;

    socket.ev.on("creds.update", async () => {
      sessionRegistered = Boolean(state.creds.registered);
      try { await saveCreds(); } catch { console.error("WhatsApp credential persistence failed."); }
    });

    socket.ev.on("connection.update", async ({ connection, lastDisconnect }) => {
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
        sessionRegistered = Boolean(state.creds.registered);
        const status = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = status === DisconnectReason.loggedOut;
        console.error("WhatsApp connection closed:", status ?? "unknown");
        try {
          await supabase.setStatus(resolveCloseStatus({ loggedOut, identityRejected }));
        } catch {
          console.error("Could not update connection status.");
        }
        if (shouldReconnect({ loggedOut, identityRejected, stopping, attempts: reconnectAttempts })) {
          scheduleReconnect();
        } else if (!stopping && !identityRejected) {
          console.error("WhatsApp reconnect limit reached; manual or scheduled restart required.");
          try { await supabase.setStatus("error"); } catch { console.error("Could not update connection status."); }
        }
      }
    });

    socket.ev.on("messages.upsert", async ({ messages, type, requestId }) => {
      if (requestId || !["notify", "append"].includes(type) || !supabase) return;
      const events = [];
      for (const message of messages ?? []) {
        try {
          const event = normalizeBaileysMessage(message);
          if (event) events.push(event);
        } catch {
          metrics.ingestionFailed += 1;
          console.warn("Inbound message normalization failed.");
        }
      }
      const outcomes = await settleInBatches(events, event => supabase.ingest(event), 5);
      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") metrics.ingestionSucceeded += 1;
        else {
          metrics.ingestionFailed += 1;
          console.warn("Inbound message persistence failed.");
        }
      }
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
