import pino from "pino";
import { loadConfig } from "./config.js";
import { createSupabaseRpc } from "./supabase.js";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
import { createWhatsAppServer } from "./http-app.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const supabase = config.enabled ? createSupabaseRpc(config) : null;
const runtime = new MultiSessionRuntime({ config, supabase, logger });

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, instanceId: runtime.instanceId }, "Shutting down WhatsApp connector gracefully.");
  const forceExitTimer = setTimeout(() => {
    logger.warn({ signal }, "Shutdown drain deadline reached; exiting.");
    process.exit(0);
  }, 10_000);
  forceExitTimer.unref?.();

  try {
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
    // Flush in-flight creds.update writes, release distributed session leases
    // for immediate rolling-deploy handoff without 440 conflict storms, and
    // stop WAL journals cleanly without clobbering healthy DB connection_status.
    await runtime.shutdown();
  } catch {
    logger.error("Shutdown cleanup failed.");
  }
  clearTimeout(forceExitTimer);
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
