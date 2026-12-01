import { createServer } from "node:http";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { loadConfig } from "./config.js";
import { normalizeBaileysMessage } from "./normalize.js";
import { createSupabaseRpc } from "./supabase.js";
import { shouldReconnect, resolveCloseStatus, buildIdentityDecision } from "./lifecycle.js";
import { ownerIdentityMatchesPhone } from "./identity.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
let reconnectTimer = null;
let pairingTimer = null;
let stopping = false;
let activeSocket = null;
let identityRejected = false;
let sessionRegistered = false;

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

function startHttpServer() {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url || "/", "http://localhost").pathname;
    if (request.method === "GET" && path === "/health") {
      return sendJson(response, 200, { ok: true });
    }
    if (request.headers.authorization !== `Bearer ${config.pairingToken}`) {
      return sendJson(response, 401, { error: "unauthorized" });
    }
    if (request.method === "GET" && path === "/status") {
      return sendJson(response, 200, {
        connected: Boolean(activeSocket?.user),
        registered: sessionRegistered,
        ready: Boolean(activeSocket && !sessionRegistered),
      });
    }
    if (request.method === "POST" && path === "/pairing") {
      try {
        const body = await readJson(request);
        const phone = String(body.phone || "").replace(/\D/g, "");
        if (!/^\d{10,15}$/.test(phone)) {
          return sendJson(response, 400, { error: "Informe o telefone com código do país e DDD." });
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
        const code = await activeSocket.requestPairingCode(phone);
        return sendJson(response, 200, { code });
      } catch (error) {
        console.error("Pairing request failed:", error.message);
        return sendJson(response, 502, { error: "Não foi possível gerar o código de pareamento. Tente novamente." });
      }
    }
    return sendJson(response, 404, { error: "not_found" });
  });
  const port = Number(process.env.PORT || 3001);
  server.listen(port, "0.0.0.0", () => console.log(`WhatsApp control API listening on port ${port}.`));
  server.on("error", (error) => console.error("WhatsApp control API failed:", error.message));
}

async function connect() {
  if (stopping) return;
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
  sessionRegistered = Boolean(state.creds.registered);
  const socket = makeWASocket({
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
  socket.ev.on("creds.update", async () => {
    sessionRegistered = Boolean(state.creds.registered);
    await saveCreds();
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
            console.error("WhatsApp session rejected: authenticated account does not match the configured connection.");
            try { await supabase.setStatus("error"); } catch (error) {
              console.error("Could not update connection status:", error.message);
            }
            socket.end(new Error("WhatsApp account identity mismatch"));
          } else {
            console.error("WhatsApp identity unavailable; connection will retry.");
            socket.end(new Error("WhatsApp identity unavailable"));
          }
          return;
        }
        console.log("WhatsApp session connected and identity verified.");
        await supabase.setStatus("connected");
      } catch (error) {
        console.error("Could not verify WhatsApp connection identity:", error.message);
        socket.end(error);
      }
    }
    if (connection === "close") {
      clearTimeout(pairingTimer);
      const status = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = status === DisconnectReason.loggedOut;
      console.error("WhatsApp connection closed:", status ?? "unknown");
      try {
        await supabase.setStatus(resolveCloseStatus({ loggedOut, identityRejected }));
      } catch (error) {
        console.error("Could not update connection status:", error.message);
      }
      if (shouldReconnect({ loggedOut, identityRejected, stopping })) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          void connect().catch(error => console.error("Reconnect failed:", error.message));
        }, 5_000);
      }
    }
  });

  socket.ev.on("messages.upsert", async ({ messages, type, requestId }) => {
    if (requestId || !["notify", "append"].includes(type)) return;
    for (const message of messages ?? []) {
      try {
        const event = normalizeBaileysMessage(message);
        if (!event) continue;
        await supabase.ingest(event);
      } catch (error) {
        console.error("Inbound message persistence failed:", error.message);
      }
    }
  });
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
  } catch (error) {
    console.error("Shutdown cleanup failed:", error.message);
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

startHttpServer();
if (config.enabled) {
  connect().catch(async error => {
    console.error("WhatsApp connector failed to start:", error.message);
    try { await supabase.setStatus("error"); } catch {}
    process.exitCode = 1;
  });
} else {
  console.log("WhatsApp connector parked: WHATSAPP_CONNECT_ENABLED is not true.");
}
