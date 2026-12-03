import pino from "pino";
import { loadConfig } from "./config.js";
import { createSupabaseRpc } from "./supabase.js";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
import { createWhatsAppServer } from "./http-app.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
const runtime = new MultiSessionRuntime({ config, supabase, logger });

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

const port = Number(process.env.PORT || 8080);
const server = createWhatsAppServer({ config, runtime, logger });
server.listen(port, "0.0.0.0", () => logger.info(`WhatsApp control API listening on port ${port}.`));
server.on("error", () => logger.error("WhatsApp control API failed."));

if (config.enabled) {
  runtime.init().catch(() => {
    runtime.journal.healthy = false;
    logger.error({ code: "connector_init_failed" }, "WhatsApp connector failed to start.");
  });
} else {
  logger.warn("WhatsApp connector parked: WHATSAPP_CONNECT_ENABLED is not true.");
}
