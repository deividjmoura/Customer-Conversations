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

const config = loadConfig();
if (!config.enabled) {
  console.log("WhatsApp connector parked: WHATSAPP_CONNECT_ENABLED is not true.");
  process.exit(0);
}

const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = createSupabaseRpc(config);
let reconnectTimer = null;
let pairingTimer = null;
let stopping = false;
let activeSocket = null;
let identityRejected = false;

async function connect() {
  if (stopping) return;
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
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
  socket.ev.on("creds.update", saveCreds);

  if (!state.creds.registered && config.pairPhone) {
    clearTimeout(pairingTimer);
    pairingTimer = setTimeout(async () => {
      if (stopping || activeSocket !== socket) return;
      try {
        const code = await socket.requestPairingCode(config.pairPhone);
        console.log("One-time WhatsApp pairing code:", code);
      } catch (error) {
        console.error("Could not request pairing code:", error.message);
      }
    }, 10_000);
  }

  socket.ev.on("connection.update", async ({ connection, lastDisconnect }) => {
    if (connection === "open") {
      clearTimeout(pairingTimer);
      try {
        const configuredPhone = await supabase.getConfiguredPhone();
        const authenticatedJids = [socket.user?.id, socket.user?.lid].filter(Boolean);
        const decision = buildIdentityDecision({ jids: authenticatedJids, configuredPhone });
        // identity_unavailable (telefone configurado ausente) não é divergência
        // de identidade, mas não podemos confirmar a sessão: termina o socket e
        // a lógica de reconexão reavalia no próximo "open". Falhas do Supabase
        // na chamada getConfiguredPhone caem no catch abaixo, também sem marcar
        // identityRejected, para que a reconexão tente novamente.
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
    // History sync is disabled and requestId events are discarded defensively.
    if (requestId || !["notify", "append"].includes(type)) return;
    for (const message of messages ?? []) {
      try {
        const event = normalizeBaileysMessage(message);
        if (!event) continue;
        await supabase.ingest(event);
      } catch (error) {
        // Never log message bodies, customer phone numbers or session material.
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
    await supabase.setStatus("disconnected");
  } catch (error) {
    console.error("Shutdown cleanup failed:", error.message);
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

connect().catch(async error => {
  console.error("WhatsApp connector failed to start:", error.message);
  try { await supabase.setStatus("error"); } catch {}
  process.exitCode = 1;
});
