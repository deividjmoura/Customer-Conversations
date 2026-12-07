import { IngestionJournal, journalId } from "./ingestion-journal.js";
import { createDiagnosticRateLimiter, mediaFailureDiagnostic, persistenceDiagnostic } from "./ingestion-diagnostics.js";
import { mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { existsSync as fsExistsSync } from "node:fs";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import {
  contactRecordsFromBaileysMessages,
  extractBaileysMessageMutation,
  isIgnorableProtocolMessage,
  isRecoverableMessage,
  normalizeBaileysContactName,
  normalizeBaileysMessage,
  normalizeBaileysMessageStatusUpdate,
} from "./normalize.js";
import { ALLOWED_MEDIA_TYPES, validateOutboundMedia } from "./media-validation.js";
import { transcodeWebmToOgg } from "./audio-transcode.js";
import { ownerIdentityMatchesPhone } from "./identity.js";
import { promiseWithTimeout } from "./http-helpers.js";
import {
  CONFLICT_COOLDOWN_MS,
  MAX_BAD_SESSION_CLOSES,
  MAX_RECONNECT_ATTEMPTS,
  SESSION_STATES,
  STABLE_OPEN_WINDOW_MS,
  buildIdentityDecision,
  classifyDisconnectReason,
  conflictDelayMs,
  identityIsVerified,
  reconnectDelayMs,
  requiresResetConfirmation,
  settleInBatches,
  shouldReconnect,
  shouldResetUnregisteredAuth,
} from "./lifecycle.js";
import {
  PairingError,
  SESSION_MARKERS,
  chatTypeForJid,
  decideRestore,
  isConnectionId,
  normalizeSendTarget,
  pairingCodeReusable,
  connectionAuthDirCandidates,
  parseCredsRegistered,
  resolveAuthDir,
  resolveCloseOutcome,
} from "./multi-session-helpers.js";

/**
 * Log técnico sanitizado de falha em estágio do pareamento (issue #27).
 * Registra APENAS: conexão (UUID), estágio, nome do erro e código da causa
 * original. Nunca registra telefone, código de pareamento, URL, token,
 * credenciais ou conteúdo de mensagens.
 */
function logPairingStageFailure(logger, connectionId, stage, error) {
  const cause = error instanceof Error ? error.cause : null;
  logger.warn({
    connectionId,
    stage,
    errorName: error instanceof Error ? error.name : typeof error,
    causeCode:
      (cause && typeof cause === "object" && typeof cause.code === "string" && cause.code) ||
      (error && typeof error === "object" && typeof error.code === "string" && error.code) ||
      "",
  }, "WhatsApp pairing stage failed.");
}

const VERSION_FETCH_TIMEOUT_MS = 10_000;
// Bound out-of-band registration changes as well as explicitly invalidated lifecycle changes.
export const CONFIGURED_IDENTITY_TTL_MS = 60_000;

function identityUnavailable(reason = "identity_lookup_failed", cause) {
  return Object.assign(new Error("identity_unavailable"), { code: "identity_unavailable", reason, cause });
}

function isVersionTuple(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((part) => Number.isSafeInteger(part) && part >= 0)
  );
}

/**
 * Prefer the revision currently advertised by WhatsApp itself. The
 * Baileys-repository helper can lag behind WhatsApp's live client revision,
 * which may allow a pairing code to be generated but cause the phone to reject
 * the subsequent device link. The repository version remains a fallback when
 * web.whatsapp.com is temporarily unavailable.
 */
export async function resolveWhatsAppVersion({
  fetchLiveVersion = fetchLatestWaWebVersion,
  fetchBaileysVersion = fetchLatestBaileysVersion,
  logger = naiveLogger(),
} = {}) {
  try {
    const live = await fetchLiveVersion({
      signal: AbortSignal.timeout(VERSION_FETCH_TIMEOUT_MS),
    });
    if (live?.isLatest === true && isVersionTuple(live.version)) {
      logger.info("Resolved WhatsApp Web version from the live WhatsApp endpoint.", {
        source: "whatsapp_web",
        version: live.version.join("."),
      });
      return live.version;
    }
    logger.warn("Live WhatsApp Web version is unavailable; trying the Baileys fallback.", {
      isLatest: live?.isLatest === true,
    });
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    logger.warn("Could not fetch the live WhatsApp Web version; trying the Baileys fallback.", {
      errorName: error instanceof Error ? error.name : typeof error,
      causeCode:
        (cause && typeof cause === "object" && typeof cause.code === "string" && cause.code) || "",
    });
  }

  try {
    const fallback = await fetchBaileysVersion();
    if (isVersionTuple(fallback?.version)) {
      logger.warn("Using the Baileys repository version as a fallback.", {
        source: "baileys_defaults",
        version: fallback.version.join("."),
        isLatest: fallback.isLatest === true,
      });
      return fallback.version;
    }
    logger.warn("Could not resolve a valid WhatsApp Web version; using the bundled version.");
  } catch (error) {
    logger.warn("Could not fetch the Baileys fallback version; using the bundled version.", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }

  return null;
}

const PAIRING_CODE_COOLDOWN_MS = 45_000;
const PAIRING_CODE_TTL_MS = 60_000;
const PAIRING_SOCKET_WAIT_MS = 10_000;
const PAIRING_SOCKET_REAL_WAIT_MS = 22_000;
const PAIRING_REQUEST_TIMEOUT_MS = 18_000;
const VERSION_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_QUEUED_MEDIA = 100;
const MEDIA_DOWNLOAD_CONCURRENCY = 2;

export const defaultFsOps = {
  readFile,
  stat,
  writeFile,
  open,
  rename,
  rm,
  mkdir,
  readdir,
  existsSync: fsExistsSync,
};

const PRIVATE_LIBRARY_LOGGER = pino({ level: "silent" });

function naiveLogger() {
  return pino({ level: process.env.LOG_LEVEL || "warn" });
}

/**
 * O Baileys chama métodos do logger sem optional chaining (ex.: `logger.trace`
 * em addTransactionCapability, `logger.child` no noise handler) e outros com
 * (`logger?.trace` no cache de Signal keys). O logger padrão do serviço é pino
 * e implementa toda a superfície, mas loggers injetados podem ser mais enxutos.
 * Completa os métodos ausentes com no-ops, preservando os originais por
 * delegação. Não altera o comportamento do cache nem a persistência das chaves.
 */
function contactPhoneFromValue(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  let candidate = value.trim();
  if (candidate.endsWith("@s.whatsapp.net")) {
    candidate = candidate.slice(0, -"@s.whatsapp.net".length).split(":")[0];
  } else if (candidate.includes("@")) {
    return null;
  }
  const digits = candidate.replace(/\D/g, "");
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

async function resolveBaileysContactPhone(contact, lidMapping) {
  for (const value of [contact?.phoneNumber, contact?.id, contact?.lid]) {
    const phone = contactPhoneFromValue(value);
    if (phone) return phone;
  }

  if (typeof lidMapping?.getPNForLID !== "function") return null;
  const lids = [contact?.id, contact?.lid].filter(
    (value) => typeof value === "string" && value.endsWith("@lid"),
  );
  for (const lid of lids) {
    try {
      const phone = contactPhoneFromValue(await lidMapping.getPNForLID(lid));
      if (phone) return phone;
    } catch {
      // A missing LID mapping is normal during partial history sync.
    }
  }
  return null;
}

const BAILEYS_LOGGER_METHODS = ["trace", "debug", "info", "warn", "error", "fatal"];

export function baileysCompatibleLogger(logger) {
  if (!logger) return logger;
  const complete =
    BAILEYS_LOGGER_METHODS.every((method) => typeof logger[method] === "function") &&
    typeof logger.child === "function";
  if (complete) return logger;
  const shim = {};
  for (const method of BAILEYS_LOGGER_METHODS) {
    shim[method] =
      typeof logger[method] === "function" ? logger[method].bind(logger) : () => {};
  }
  // O resultado de child() também precisa da superfície completa.
  shim.child =
    typeof logger.child === "function"
      ? (...args) => baileysCompatibleLogger(logger.child(...args))
      : () => baileysCompatibleLogger(shim);
  return shim;
}

/**
 * Uma conexão WhatsApp: socket, credenciais, contadores e fila de reconexão.
 * Cada instância é totalmente isolada: diretório de autenticação, socket,
 * timers, código de pareamento e tentativas de reconexão. Uma falha em uma
 * sessão secundária nunca altera o estado da sessão principal.
 */
export class WhatsAppSession {
  constructor({
    connectionId,
    authDir,
    legacy = false,
    runtime,
    logger,
    supabase,
    fsOps = defaultFsOps,
    makeSocket = makeWASocket,
  }) {
    if (!isConnectionId(connectionId)) throw new Error("invalid_connection_id");
    this.connectionId = connectionId;
    this.authDir = authDir;
    this.legacy = legacy;
    this.runtime = runtime;
    this.logger = baileysCompatibleLogger(logger);
    this.supabase = supabase;
    this.fsOps = fsOps;
    this.makeSocket = makeSocket;

    this.configuredIdentity = null;
    this.configuredIdentityGeneration = 0;
    this.socket = null;
    this.authState = null;
    this.saveCreds = null;
    this.socketPairingReady = false;
    this.connecting = false;
    this.connectPromise = null;
    this.stopping = false;
    this.disabled = false;
    this.identityRejected = false;
    this.loggedOut = false;
    this.corrupted = false;
    this.badSessionCount = 0;
    this.conflictPaused = false;
    this.lifecycleState = SESSION_STATES.DISCONNECTED;
    this.registered = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.openedAtMs = 0;
    this.stableOpenTimer = null;
    this.leaseHeld = false;
    this.leaseEpoch = null;
    this.leaseTimer = null;
    this.credsSavePromise = Promise.resolve();
    this.zombieDetectedAt = 0;
    this.codeState = null;
    this.codeTimer = null;
    this.authResetInProgress = false;
    this.pendingNewLoginRestart = false;
    this.lastCloseCode = null;
    this.lastPairingIsNewLogin = false;
    this.lastConnectedAt = null;
    this.lastIngestionAt = null;
    this.pairingInFlight = new Map();
    this.groupMetadataCache = new Map();
    this.recentHistoryRequests = new Map();
    this.recentHistorySeeded = new Set();
    this.historyMessages = 0;
    this.liveMessages = 0;
    this.ignoredHistoryEvents = 0;
  }

  invalidateConfiguredIdentity() {
    this.configuredIdentityGeneration += 1;
    this.configuredIdentity = null;
  }

  // Centralize invalidation so every replacement/close/reset (including direct assignments)
  // fences old lookups. Ordinary creds.update mutates the same auth state and does not refetch.
  get socket() { return this._socket; }
  set socket(value) {
    if (this._socket !== value) this.invalidateConfiguredIdentity();
    this._socket = value;
  }
  get authState() { return this._authState; }
  set authState(value) {
    if (this._authState !== value) this.invalidateConfiguredIdentity();
    this._authState = value;
  }

  authFile(name) {
    return `${this.authDir}/${name}`;
  }

  async readMarker(name) {
    try {
      await this.fsOps.stat(this.authFile(name));
      return true;
    } catch {
      return false;
    }
  }

  async writeMarker(name) {
    try {
      await this.fsOps.mkdir(this.authDir, { recursive: true });
      await this.fsOps.writeFile(this.authFile(name), new Date().toISOString(), "utf8");
    } catch {
      this.logger.warn("Could not persist WhatsApp session marker.", { marker: name });
    }
  }

  async removeMarker(name) {
    try {
      await this.fsOps.rm(this.authFile(name), { force: true });
    } catch {
      this.logger.warn("Could not remove WhatsApp session marker.", { marker: name });
    }
  }

  async hasCredentials() {
    try {
      await this.fsOps.stat(this.authFile("creds.json"));
      return true;
    } catch {
      return false;
    }
  }

  async readRegisteredFlag() {
    try {
      const raw = await this.fsOps.readFile(this.authFile("creds.json"), "utf8");
      return parseCredsRegistered(raw);
    } catch {
      return null;
    }
  }

  async inspect() {
    const [hasCredentials, disabled, loggedOut, identityRejected, corrupted] = await Promise.all([
      this.hasCredentials(),
      this.readMarker(SESSION_MARKERS.disabled),
      this.readMarker(SESSION_MARKERS.loggedOut),
      this.readMarker(SESSION_MARKERS.identityRejected),
      this.readMarker(SESSION_MARKERS.corrupted),
    ]);
    const registered = hasCredentials ? await this.readRegisteredFlag() : false;
    return { hasCredentials, registered, disabled, loggedOut, identityRejected, corrupted };
  }

  applyInspection(inspection) {
    if (!inspection) return;
    if (!this.authState) {
      this.registered =
        inspection.registered === true ||
        (inspection.registered === null && this.legacy && Boolean(inspection.hasCredentials));
    }
    this.disabled = Boolean(inspection.disabled);
    this.loggedOut = Boolean(inspection.loggedOut);
    this.identityRejected = Boolean(inspection.identityRejected);
    this.corrupted = Boolean(inspection.corrupted);
    if (this.loggedOut) this.lifecycleState = SESSION_STATES.LOGGED_OUT;
    else if (this.corrupted) this.lifecycleState = SESSION_STATES.CORRUPTED;
  }

  clearPairingCode() {
    this.codeState = null;
    clearTimeout(this.codeTimer);
    this.codeTimer = null;
  }

  clearReconnectTimer() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  clearStableOpenTimer() {
    clearTimeout(this.stableOpenTimer);
    this.stableOpenTimer = null;
  }

  clearLeaseTimer() {
    clearInterval(this.leaseTimer);
    this.leaseTimer = null;
  }

  disposeSocket(socket, reason) {
    if (!socket) return;
    try {
      socket.end?.(reason ? new Error(reason) : undefined);
    } catch {
      // Already closed.
    }
    try {
      socket.ev?.removeAllListeners?.();
    } catch {
      // Ignore test doubles without EventEmitter methods.
    }
    try {
      socket.ws?.removeAllListeners?.();
    } catch {
      // Ignore transport cleanup failures.
    }
  }

  holderId() {
    return this.runtime?.instanceId ?? "default-instance";
  }

  leaseTtlSeconds() {
    const ms = Number(this.runtime?.config?.leaseTtlMs ?? 90_000);
    return Math.max(15, Math.round(ms / 1000));
  }

  leaseHeartbeatMs() {
    return Math.max(5_000, Number(this.runtime?.config?.leaseHeartbeatMs ?? 30_000));
  }

  stableOpenWindowMs() {
    return Math.max(100, Number(this.runtime?.config?.stableOpenWindowMs ?? STABLE_OPEN_WINDOW_MS));
  }

  async acquireLease() {
    if (typeof this.supabase?.acquireSessionLease !== "function") {
      this.leaseHeld = true;
      return { acquired: true, localOnly: true };
    }
    const res = await this.supabase.acquireSessionLease(
      this.connectionId,
      this.holderId(),
      this.leaseTtlSeconds(),
    );
    if (res?.acquired === true) {
      this.leaseHeld = true;
      this.leaseEpoch = res.lease_epoch ?? null;
      this.conflictPaused = false;
      this.startLeaseHeartbeat();
      return { acquired: true, epoch: this.leaseEpoch };
    }
    this.leaseHeld = false;
    this.conflictPaused = true;
    this.lifecycleState = SESSION_STATES.CONFLICT_PAUSED;
    if (this.runtime?.metrics) this.runtime.metrics.leaseConflicts += 1;
    this.logger.warn({
      connectionId: this.connectionId,
      holderId: res?.holder_id ?? "unknown",
    }, "WhatsApp session lease held by another instance; deferring connection.");
    this.scheduleConflictReconnect();
    return { acquired: false, holderId: res?.holder_id ?? null };
  }

  startLeaseHeartbeat() {
    this.clearLeaseTimer();
    if (typeof this.supabase?.acquireSessionLease !== "function") return;
    this.leaseTimer = setInterval(async () => {
      if (this.stopping || this.disabled || !this.leaseHeld) return;
      try {
        const res = await this.supabase.acquireSessionLease(
          this.connectionId,
          this.holderId(),
          this.leaseTtlSeconds(),
        );
        if (res?.acquired === false) {
          this.leaseHeld = false;
          this.conflictPaused = true;
          this.lifecycleState = SESSION_STATES.CONFLICT_PAUSED;
          this.clearLeaseTimer();
          if (this.runtime?.metrics) this.runtime.metrics.leaseFenced += 1;
          this.logger.warn({
            connectionId: this.connectionId,
            holderId: res?.holder_id ?? "unknown",
          }, "WhatsApp session lease lost; fencing local socket to prevent 440 split-brain.");
          const active = this.socket;
          this.socket = null;
          this.socketPairingReady = false;
          this.disposeSocket(active, "WhatsApp session lease lost");
          this.scheduleConflictReconnect();
        } else if (res?.lease_epoch != null) {
          this.leaseEpoch = res.lease_epoch;
        }
      } catch {
        this.logger.warn({ connectionId: this.connectionId }, "WhatsApp session lease heartbeat failed.");
      }
    }, this.leaseHeartbeatMs());
    this.leaseTimer.unref?.();
  }

  async releaseLease() {
    this.clearLeaseTimer();
    const wasHeld = this.leaseHeld;
    this.leaseHeld = false;
    this.leaseEpoch = null;
    if (!wasHeld || typeof this.supabase?.releaseSessionLease !== "function") return;
    try {
      await this.supabase.releaseSessionLease(this.connectionId, this.holderId());
    } catch {
      this.logger.warn({ connectionId: this.connectionId }, "Could not release WhatsApp session lease.");
    }
  }

  async healCorruptedCredsIfNeeded() {
    const credsPath = this.authFile("creds.json");
    const backupPath = this.authFile("creds.json.bak");
    let raw = null;
    try {
      raw = await this.fsOps.readFile(credsPath, "utf8");
    } catch {
      // Missing primary creds.json: inspect backup in case crash interrupted rename.
    }
    if (raw !== null && parseCredsRegistered(raw) !== null) return false;
    let backupRaw = null;
    try {
      backupRaw = await this.fsOps.readFile(backupPath, "utf8");
    } catch {
      return false;
    }
    if (parseCredsRegistered(backupRaw) === null) return false;
    try {
      await this.fsOps.mkdir(this.authDir, { recursive: true });
      const tmpPath = this.authFile(`creds.json.heal.${process.pid}`);
      await this.fsOps.writeFile(tmpPath, backupRaw, "utf8");
      if (typeof this.fsOps.rename === "function") {
        await this.fsOps.rename(tmpPath, credsPath);
      } else {
        await this.fsOps.writeFile(credsPath, backupRaw, "utf8");
      }
      if (this.runtime?.metrics) this.runtime.metrics.credsRestoredFromBackup += 1;
      this.logger.warn({ connectionId: this.connectionId }, "Restored corrupted WhatsApp creds.json from atomic backup.");
      return true;
    } catch {
      this.logger.error({ connectionId: this.connectionId }, "Could not restore WhatsApp creds.json from backup.");
      return false;
    }
  }

  persistCredsAtomically(saveCreds) {
    this.credsSavePromise = this.credsSavePromise
      .catch(() => {})
      .then(async () => {
        if (this.runtime?.isPurgeLocked?.(this.connectionId)) return;
        await saveCreds();
        const credsPath = this.authFile("creds.json");
        let raw = null;
        try {
          raw = await this.fsOps.readFile(credsPath, "utf8");
        } catch {
          return;
        }
        if (parseCredsRegistered(raw) === null) return;
        const tmpPath = this.authFile(`creds.json.bak.tmp.${process.pid}`);
        const backupPath = this.authFile("creds.json.bak");
        if (typeof this.fsOps.open === "function" && typeof this.fsOps.rename === "function") {
          const handle = await this.fsOps.open(tmpPath, "w");
          try {
            await handle.writeFile(raw, "utf8");
            await handle.sync();
          } catch (backupError) {
            await handle.close().catch(() => {});
            await this.fsOps.rm?.(tmpPath, { force: true }).catch(() => {});
            throw backupError;
          }
          await handle.close();
          try {
            await this.fsOps.rename(tmpPath, backupPath);
          } catch (renameError) {
            await this.fsOps.rm?.(tmpPath, { force: true }).catch(() => {});
            throw renameError;
          }
        } else {
          await this.fsOps.writeFile(backupPath, raw, "utf8");
        }
      });
    return this.credsSavePromise;
  }

  async flushCredsSave() {
    try {
      await this.credsSavePromise;
    } catch {
      // Errors already logged by creds.update handler.
    }
  }

  async clearAuthDirectory() {
    if (this.legacy && typeof this.fsOps.readdir === "function") {
      await this.fsOps.mkdir(this.authDir, { recursive: true });
      const entries = await this.fsOps.readdir(this.authDir);
      for (const entry of entries) {
        if (["connections", ".ingestion", ".outbound"].includes(String(entry))) continue;
        await this.fsOps.rm(this.authFile(String(entry)), { recursive: true, force: true });
      }
      return;
    }
    await this.fsOps.rm(this.authDir, { recursive: true, force: true });
    await this.fsOps.mkdir(this.authDir, { recursive: true });
  }

  async setStatus(status) {
    if (!this.supabase?.setStatus) return;
    try {
      await this.supabase.setStatus(this.connectionId, status);
    } catch {
      this.logger.error("Could not update WhatsApp connection status.", { status });
    }
  }

  async waitForPairingSocket(timeoutMs = PAIRING_SOCKET_WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.disabled || this.stopping) return null;
      if (this.socket?.requestPairingCode && this.socketPairingReady) return this.socket;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  }

  /**
   * Inicializa o socket uma única vez por conexão. Chamadas concorrentes
   * (restauração + pareamento manual) compartilham a mesma promise, então
   * nunca existem dois `connect()` simultâneos para o mesmo número.
   */
  async connect() {
    if (this.stopping || this.disabled) return null;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.startSocket().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  async startSocket() {
    if (this.connecting || this.stopping) return null;
    this.connecting = true;
    this.lifecycleState = this.reconnectAttempts > 0 ? SESSION_STATES.RECONNECTING : SESSION_STATES.CONNECTING;
    this.invalidateConfiguredIdentity();
    try {
      this.clearReconnectTimer();
      this.clearStableOpenTimer();

      const lease = await this.acquireLease();
      if (!lease.acquired) {
        return null;
      }

      await this.healCorruptedCredsIfNeeded();
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      this.authState = state;
      this.saveCreds = saveCreds;
      this.registered = Boolean(state.creds?.registered);

      if (this.socket) {
        const previous = this.socket;
        this.socket = null;
        this.socketPairingReady = false;
        this.disposeSocket(previous, "Replacing stale WhatsApp socket");
      }

      const version = await this.runtime.resolveVersion();
      const socket = this.makeSocket({
        ...(version ? { version } : {}),
        // Cache apenas em memória as leituras repetidas das chaves Signal.
        // O store original continua responsável por persistir cada escrita no volume.
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, PRIVATE_LIBRARY_LOGGER),
        },
        logger: PRIVATE_LIBRARY_LOGGER,
        // O WhatsApp exige uma identidade de navegador reconhecível durante
        // o fluxo de vinculação por código. "Ubuntu/Desktop" funciona para
        // sessões já autenticadas, mas não é uma identidade de navegador
        // suficientemente específica para o handshake de pairing code.
        // Novas sessões usam Chrome desktop; sessões registradas preservam
        // a identidade anterior para manter o comportamento de histórico.
        browser: state.creds?.registered
          ? Browsers.ubuntu("Desktop")
          : Browsers.macOS("Chrome"),
        connectTimeoutMs: 60_000,
        keepAliveIntervalMs: 30_000,
        syncFullHistory: true,
        shouldSyncHistoryMessage: () => true,
        markOnlineOnConnect: false,
        emitOwnEvents: true,
      });

      this.socket = socket;
      this.socketPairingReady = false;
      this.zombieDetectedAt = 0;
      this.attach(socket, state, saveCreds);
      this.logger.info("WhatsApp socket started.", { connectionId: this.connectionId, legacy: this.legacy });
      return socket;
    } catch (error) {
      this.logger.error("WhatsApp socket start failed.", { connectionId: this.connectionId });
      throw error;
    } finally {
      this.connecting = false;
    }
  }

  attach(socket, state, saveCreds) {
    socket.ev.on("creds.update", async () => {
      // Exclusão definitiva: nunca regravar credenciais de uma conexão em purga.
      if (this.runtime?.isPurgeLocked?.(this.connectionId)) return;
      this.registered = Boolean(state.creds.registered);
      try {
        await this.persistCredsAtomically(saveCreds);
      } catch (error) {
        if (this.runtime?.metrics) this.runtime.metrics.credsSaveFailures += 1;
        this.logger.error({
          connectionId: this.connectionId,
          errorCode: error?.code ?? null,
        }, "WhatsApp credential persistence failed.");
      }
    });

    socket.ev.on("connection.update", async ({ connection, qr, lastDisconnect, isNewLogin }) => {
      // Ignore events from sockets that were already replaced or closed by
      // this session. This is what prevents an old secondary socket from
      // changing the status of the active session.
      if (socket !== this.socket) return;

      if (isNewLogin) {
        this.lastPairingIsNewLogin = true;
        this.pendingNewLoginRestart = true;
        this.logger.info({
          connectionId: this.connectionId,
          registered: Boolean(state.creds?.registered),
          hasIdentity: Boolean(state.creds?.me),
        }, "WhatsApp reported a new paired login.");
      }

      // Em sockets reais do Baileys (`socket.ws` presente), `connection === "connecting"`
      // dispara em `process.nextTick()` ANTES de `ws.isOpen` e do handshake Noise
      // (`validateConnection`). Chamar `requestPairingCode` antes do evento `qr`
      // (`pair-device`) grava `creds.me` prematuramente e falha com `Connection Closed`,
      // fazendo reconexões seguintes enviarem `generateLoginNode` em vez de registrar.
      const hasRealTransport = Boolean(socket?.ws);
      if (qr || (!hasRealTransport && connection === "connecting")) {
        this.socketPairingReady = true;
        if (!this.registered) {
          this.lifecycleState = SESSION_STATES.QR_PENDING;
        }
      }

      if (connection === "open") {
        this.pendingNewLoginRestart = false;
        await this.handleOpen(socket);
        return;
      }

      if (connection === "close") {
        await this.handleClose(socket, state, lastDisconnect);
      }
    });

    socket.ev.on("messaging-history.set", async ({ messages, contacts, chats, syncType, isLatest, progress }) => {
      if (socket !== this.socket) return;
      const count = Array.isArray(messages) ? messages.length : 0;
      this.historyMessages += count;
      this.runtime.metrics.historyBatches += 1;
      this.runtime.metrics.historyMessagesReceived += count;
      this.logger.info("WhatsApp history sync received.", {
        connectionId: this.connectionId,
        messages: count,
        contacts: Array.isArray(contacts) ? contacts.length : 0,
        chats: Array.isArray(chats) ? chats.length : 0,
        syncType: syncType ?? null,
        isLatest: isLatest ?? null,
        progress: progress ?? null,
      });
      // Conversation.name/displayName também vem no histórico de chats. É
      // uma fonte de nomes que não aparece em todos os eventos contacts.*.
      // Grupos e broadcasts são descartados pelo resolvedor de JID.
      const contactRecords = [
        ...(Array.isArray(contacts) ? contacts : []),
        ...(Array.isArray(chats) ? chats : []),
        ...contactRecordsFromBaileysMessages(messages),
      ];
      const contactSync = this.runtime.syncContacts(this, contactRecords);
      await this.runtime.ingest(this, messages, "history");
      await contactSync;
    });

    socket.ev.on("chats.upsert", async (chats) => {
      if (socket !== this.socket) return;
      await this.runtime.syncContacts(this, chats);
    });

    socket.ev.on("chats.update", async (chats) => {
      if (socket !== this.socket) return;
      await this.runtime.syncContacts(this, chats);
    });

    socket.ev.on("contacts.upsert", async (contacts) => {
      if (socket !== this.socket) return;
      await this.runtime.syncContacts(this, contacts);
    });

    socket.ev.on("contacts.update", async (contacts) => {
      if (socket !== this.socket) return;
      await this.runtime.syncContacts(this, contacts);
    });

    socket.ev.on("messages.upsert", async ({ messages, type, requestId }) => {
      if (socket !== this.socket) return;
      const batch = Array.isArray(messages) ? messages : [];
      const fromMeCount = batch.filter((message) => message?.key?.fromMe === true).length;
      this.runtime.metrics.liveBatches += 1;
      this.runtime.metrics.liveMessagesReceived += batch.length;
      if (type === "notify") this.runtime.metrics.liveNotifyBatches += 1;
      if (type === "append") this.runtime.metrics.liveAppendBatches += 1;
      this.runtime.metrics.liveFromMeMessages += fromMeCount;
      this.runtime.metrics.liveInboundMessages += batch.length - fromMeCount;
      if (requestId) this.runtime.metrics.liveRequestIdBatches += 1;
      this.runtime.metrics.lastUpsertAt = new Date().toISOString();
      this.runtime.metrics.lastUpsertType = type ?? null;
      this.runtime.metrics.lastUpsertCount = batch.length;
      this.runtime.metrics.lastUpsertFromMeCount = fromMeCount;
      this.runtime.metrics.lastUpsertRequestId = Boolean(requestId);
      this.liveMessages += batch.length;
      // Placeholders sem conteúdo não viram mensagens: extractPayload falha e
      // o normalizador descarta. Mantém a mesma proteção do runtime legado.
      if (!["notify", "append"].includes(type) && !requestId) return;
      if (requestId) this.runtime.metrics.liveRequestIdFromMeMessages += fromMeCount;
      const recovery = requestId ? this.recentHistoryRequests.get(requestId) : null;
      await this.runtime.ingest(this, batch, recovery ? "history" : "live");
      // Persist direct-chat pushName in the background; never block live ingestion.
      const messageContacts = contactRecordsFromBaileysMessages(batch);
      if (messageContacts.length) void this.runtime.syncContacts(this, messageContacts);
      void this.reconcileRecentHistory(batch, requestId).catch(() => {
        this.logger.warn({ code: "recent_history_request_failed" }, "Recent history reconciliation deferred until next connection.");
      });
    });

    socket.ev.on("messages.update", async (updates) => {
      if (socket !== this.socket) return;
      const entries = Array.isArray(updates) ? updates : [];
      if (entries.length === 0) return;
      await this.runtime.handleMessageUpdates(this, entries);
    });
  }

  async reconcileRecentHistory(messages, requestId) {
    const socket = this.socket;
    if (typeof socket?.fetchMessageHistory !== "function" || !Array.isArray(messages)) return;
    const grouped = new Map();
    if (!requestId) {
      for (const message of messages) {
        const jid = message?.key?.remoteJid;
        if (!jid) continue;
        if (!grouped.has(jid)) grouped.set(jid, []);
        grouped.get(jid).push(message);
      }
      if (grouped.size > 1) {
        for (const batch of grouped.values()) await this.reconcileRecentHistory(batch);
        return;
      }
    }
    const chat = messages[0]?.key?.remoteJid;
    const prior = requestId ? this.recentHistoryRequests.get(requestId) : null;
    if (requestId && !prior) return;
    if (!prior && this.recentHistorySeeded.has(chat)) return;
    if (requestId) this.recentHistoryRequests.delete(requestId);
    if (prior && (prior.depth >= 3 || messages.length < 100)) return;
    const candidates = messages.filter((message) => isRecoverableMessage(message)
      && ![message.key?.remoteJid, message.key?.remoteJidAlt].includes("status@broadcast"));
    const anchor = candidates.sort((a, b) => Number(a.messageTimestamp?.low ?? a.messageTimestamp) - Number(b.messageTimestamp?.low ?? b.messageTimestamp))[0];
    if (!anchor || anchor.key.id === prior?.anchor) return;
    this.recentHistorySeeded.add(chat);
    if (this.recentHistorySeeded.size > 1000) this.recentHistorySeeded.delete(this.recentHistorySeeded.values().next().value);
    // Read-only history request; never sends a customer message or resets auth.
    const id = await promiseWithTimeout(socket.fetchMessageHistory(100, anchor.key, anchor.messageTimestamp), 15_000);
    if (socket !== this.socket || typeof id !== "string") return;
    this.recentHistoryRequests.set(id, { depth: (prior?.depth ?? 0) + 1, anchor: anchor.key.id });
    this.runtime.metrics.historyRecoveryRequests += 1;
  }

  async handleOpen(socket) {
    if (socket !== this.socket) return;
    const generation = this.configuredIdentityGeneration;
    const isCurrent = () => socket === this.socket && generation === this.configuredIdentityGeneration && !this.stopping;
    const authenticatedJids = [socket.user?.id, socket.user?.lid].filter(Boolean);
    clearTimeout(this.codeTimer);
    try {
      const configuredPhone = await this.runtime.getConfiguredPhone(this.connectionId);
      if (!isCurrent()) return;
      const decision = buildIdentityDecision({ jids: authenticatedJids, configuredPhone });
      if (!decision.verified) {
        this.identityRejected = decision.reason === "identity_mismatch";
        if (this.identityRejected) {
          this.logger.error("WhatsApp session rejected: account does not match configured connection.", {
            connectionId: this.connectionId,
          });
          // Persistir a rejeição evita reiniciar o socket a cada boot com as
          // mesmas credenciais divergentes (sem apagar nada). A conexão
          // legada fica de fora: o número principal nunca deve deixar de ser
          // restaurado por um cadastro divergente.
          if (!this.legacy) {
            await this.writeMarker(SESSION_MARKERS.identityRejected);
          }
          if (!isCurrent()) return;
          await this.setStatus("error");
        } else {
          this.logger.error("WhatsApp identity unavailable; connection will retry.", {
            connectionId: this.connectionId,
          });
        }
        if (!isCurrent()) return;
        try {
          socket.end(new Error("WhatsApp identity verification failed"));
        } catch {
          // Already closed.
        }
        return;
      }
      if (identityIsVerified(decision)) {
        this.identityRejected = false;
        await this.removeMarker(SESSION_MARKERS.identityRejected);
      }
      if (!isCurrent()) return;
      this.loggedOut = false;
      this.corrupted = false;
      this.conflictPaused = false;
      this.lifecycleState = SESSION_STATES.CONNECTED;
      this.openedAtMs = Date.now();
      this.clearStableOpenTimer();
      this.stableOpenTimer = setTimeout(() => {
        if (this.socket === socket && !this.stopping) {
          this.reconnectAttempts = 0;
          this.badSessionCount = 0;
        }
      }, this.stableOpenWindowMs());
      this.stableOpenTimer.unref?.();
      this.lastConnectedAt = new Date().toISOString();
      this.runtime.metrics.lastConnectedAt = this.lastConnectedAt;
      await this.removeMarker(SESSION_MARKERS.loggedOut);
      await this.removeMarker(SESSION_MARKERS.corrupted);
      if (!isCurrent()) return;
      this.recentHistorySeeded = new Set();
      this.recentHistoryRequests.clear();
      this.logger.info("WhatsApp session connected and identity verified.", {
        connectionId: this.connectionId,
      });
      await this.setStatus("connected");
    } catch {
      if (!isCurrent()) return;
      // Unavailable is retryable, never persist an identity-mismatch marker on RPC failure.
      this.identityRejected = false;
      this.logger.error("Could not verify WhatsApp connection identity.", {
        connectionId: this.connectionId,
      });
      try {
        socket.end(new Error("WhatsApp identity verification failed"));
      } catch {
        // Already closed.
      }
    }
  }

  async handleClose(socket, state, lastDisconnect) {
    if (socket !== this.socket) return;
    clearTimeout(this.codeTimer);
    this.clearStableOpenTimer();
    const wasStableOpen =
      this.openedAtMs > 0 && Date.now() - this.openedAtMs >= this.stableOpenWindowMs();
    this.openedAtMs = 0;
    if (wasStableOpen) {
      this.reconnectAttempts = 0;
      this.badSessionCount = 0;
    }

    this.socket = null;
    this.socketPairingReady = false;
    this.disposeSocket(socket);
    this.registered = Boolean(state.creds.registered);

    const disconnectError = lastDisconnect?.error;
    const statusCandidates = [
      disconnectError?.output?.statusCode,
      disconnectError?.statusCode,
    ];
    const statusCode = statusCandidates.find((value) => Number.isInteger(value)) ?? null;
    this.lastCloseCode = statusCode;
    const classification = classifyDisconnectReason({
      statusCode,
      registered: Boolean(state.creds?.registered),
    });
    const loggedOut =
      statusCode === DisconnectReason.loggedOut || classification === "logged_out";
    this.clearPairingCode();
    this.logger.error({
      connectionId: this.connectionId,
      statusCode: this.lastCloseCode,
      classification,
      registered: Boolean(state.creds?.registered),
      hasIdentity: Boolean(state.creds?.me),
      isNewLogin: this.lastPairingIsNewLogin,
      disconnectErrorName: disconnectError instanceof Error ? disconnectError.name : typeof disconnectError,
    }, "WhatsApp connection closed.");

    if (this.disabled) {
      this.lifecycleState = SESSION_STATES.DISCONNECTED;
      await this.releaseLease();
      return;
    }

    // WhatsApp Business accounts have a known 516 rejection after pair-success
    // in a current server-side rollout. Preserve auth state and stop retries.
    if (classification === "business_pairing_rejected") {
      this.disabled = true;
      this.lifecycleState = SESSION_STATES.DISCONNECTED;
      this.clearReconnectTimer();
      await this.releaseLease();
      await this.writeMarker(SESSION_MARKERS.disabled);
      await this.setStatus("error");
      this.logger.error({
        connectionId: this.connectionId,
        statusCode,
        registered: false,
        hasIdentity: Boolean(state.creds?.me),
        authPreserved: true,
      }, "WhatsApp rejected the unregistered Business pairing handshake; auth state preserved and automatic retries stopped.");
      return;
    }

    if (shouldResetUnregisteredAuth({ registered: state.creds.registered, statusCode })) {
      this.logger.warn({
        connectionId: this.connectionId,
        statusCode,
        registered: false,
        hasIdentity: Boolean(state.creds?.me),
      }, "Unregistered WhatsApp pairing state expired; resetting auth data.");
      await this.resetUnregisteredAuthAndReconnect();
      return;
    }

    // 440 connectionReplaced: another client/replica took over the session.
    // Release local lease and enter conflict_paused cooldown instead of immediate ping-pong!
    if (classification === "conflict_replaced") {
      this.conflictPaused = true;
      this.lifecycleState = SESSION_STATES.CONFLICT_PAUSED;
      if (this.runtime?.metrics) this.runtime.metrics.sessionConflicts += 1;
      await this.releaseLease();
      if (!this.stopping) {
        this.logger.warn({
          connectionId: this.connectionId,
          statusCode,
        }, "WhatsApp session replaced (440); pausing local reconnect to avoid split-brain.");
        this.scheduleConflictReconnect();
      }
      return;
    }

    // 500 badSession: track consecutive Signal/auth failures before marking corrupted.
    if (classification === "bad_session") {
      this.badSessionCount += 1;
      if (this.runtime?.metrics) this.runtime.metrics.badSessionCloses += 1;
      if (this.badSessionCount >= MAX_BAD_SESSION_CLOSES) {
        this.corrupted = true;
        this.lifecycleState = SESSION_STATES.CORRUPTED;
        await this.releaseLease();
        await this.writeMarker(SESSION_MARKERS.corrupted);
        await this.setStatus("error");
        this.logger.error({
          connectionId: this.connectionId,
          badSessionCount: this.badSessionCount,
        }, "WhatsApp session marked corrupted after repeated 500 badSession errors; manual action required.");
        return;
      }
    }

    if (loggedOut) {
      this.loggedOut = true;
      this.lifecycleState = SESSION_STATES.LOGGED_OUT;
      await this.releaseLease();
      // Credentials are preserved on purpose. The marker keeps the service
      // from resurrecting an invalidated session on the next boot.
      await this.writeMarker(SESSION_MARKERS.loggedOut);
    }

    const outcome = resolveCloseOutcome({
      statusCode: this.lastCloseCode,
      registered: state.creds.registered,
      loggedOut,
      identityRejected: this.identityRejected,
      corrupted: this.corrupted,
      attempts: this.reconnectAttempts,
      stopping: this.stopping,
      maxAttempts: MAX_RECONNECT_ATTEMPTS,
    });

    await this.setStatus(outcome.status);

    const immediateRestart =
      this.pendingNewLoginRestart ||
      this.lastCloseCode === DisconnectReason.restartRequired ||
      classification === "restart_required";
    this.pendingNewLoginRestart = false;

    if (outcome.reconnect && shouldReconnect({
      loggedOut,
      identityRejected: this.identityRejected,
      corrupted: this.corrupted,
      stopping: this.stopping,
      attempts: this.reconnectAttempts,
    })) {
      this.scheduleReconnect({ immediate: immediateRestart });
    } else if (!this.stopping) {
      await this.releaseLease();
      this.logger.error("WhatsApp reconnect limit reached; manual reconnect required.", {
        connectionId: this.connectionId,
      });
      await this.setStatus("error");
    }
  }

  scheduleConflictReconnect() {
    if (this.disabled || this.stopping || this.loggedOut || this.identityRejected || this.corrupted) {
      return;
    }
    const baseMs = Number(this.runtime?.config?.conflictCooldownMs ?? CONFLICT_COOLDOWN_MS);
    const delay = conflictDelayMs(baseMs);
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      if (this.disabled || this.stopping) return;
      void this.connect().catch(() => {
        this.scheduleConflictReconnect();
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  scheduleReconnect({ immediate = false } = {}) {
    if (this.disabled || this.stopping) return;
    if (!shouldReconnect({
      loggedOut: this.loggedOut,
      identityRejected: this.identityRejected,
      corrupted: this.corrupted,
      stopping: this.stopping,
      attempts: this.reconnectAttempts,
    })) {
      return;
    }
    this.lifecycleState = SESSION_STATES.RECONNECTING;
    if (!immediate) {
      this.reconnectAttempts += 1;
    }
    this.runtime.metrics.reconnects += 1;
    const delay = immediate ? 250 : reconnectDelayMs(Math.max(1, this.reconnectAttempts));
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      void this.connect().catch(async () => {
        this.logger.error("WhatsApp reconnect attempt failed.", { connectionId: this.connectionId });
        await this.setStatus("error");
        this.scheduleReconnect();
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  async clearSessionAuthForPairing({ allowRegistered = false } = {}) {
    if (this.stopping) return false;
    if (this.legacy && allowRegistered) return false;
    if (!allowRegistered && (this.registered || this.authState?.creds?.registered === true)) {
      return false;
    }
    this.invalidateConfiguredIdentity();
    const previousSocket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.saveCreds = null;
    this.registered = false;
    this.loggedOut = false;
    this.identityRejected = false;
    this.corrupted = false;
    this.badSessionCount = 0;
    this.conflictPaused = false;
    this.lifecycleState = SESSION_STATES.DISCONNECTED;
    this.disabled = false;
    this.pendingNewLoginRestart = false;
    this.reconnectAttempts = 0;
    this.clearPairingCode();
    this.clearReconnectTimer();
    this.clearStableOpenTimer();
    this.disposeSocket(previousSocket, "Resetting WhatsApp pairing state");
    await this.clearAuthDirectory();
    await this.removeMarker(SESSION_MARKERS.disabled);
    await this.removeMarker(SESSION_MARKERS.loggedOut);
    await this.removeMarker(SESSION_MARKERS.identityRejected);
    await this.removeMarker(SESSION_MARKERS.corrupted);
    await this.setStatus("pending");
    return true;
  }

  async resetUnregisteredAuthAndReconnect() {
    if (this.authResetInProgress || this.stopping || this.disabled) return false;
    if (this.registered || this.authState?.creds?.registered === true) return false;
    this.authResetInProgress = true;
    this.invalidateConfiguredIdentity();
    const previousSocket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.registered = false;
    this.clearPairingCode();
    this.clearStableOpenTimer();
    this.reconnectAttempts = 0;
    try {
      this.disposeSocket(previousSocket, "Resetting incomplete WhatsApp pairing state");
      await this.clearAuthDirectory();
      await this.setStatus("pending");
    } catch {
      this.logger.error("Could not reset incomplete WhatsApp authentication state.");
      return false;
    } finally {
      this.authResetInProgress = false;
    }
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      void this.connect().catch(() => {
        this.logger.error("Clean WhatsApp reconnect failed.", { connectionId: this.connectionId });
        this.scheduleReconnect();
      });
    }, 250);
    this.reconnectTimer.unref?.();
    return true;
  }

  async requestPairing(phone, options = {}) {
    if (!phone) {
      throw new PairingError("invalid_phone", "Informe um telefone válido com DDD e código do país.", 400);
    }
    if (this.stopping) {
      throw new PairingError("service_stopping", "O serviço está reiniciando. Tente novamente em alguns segundos.", 503);
    }
    if (this.pairingInFlight.has(phone)) return this.pairingInFlight.get(phone);
    const promise = this.performPairing(phone, options).finally(() => {
      this.pairingInFlight.delete(phone);
    });
    this.pairingInFlight.set(phone, promise);
    return promise;
  }

  async performPairing(phone, { forceReset = false } = {}) {
    // Pairing may follow registration edits: always validate against a fresh DB identity.
    this.invalidateConfiguredIdentity();
    // Valida a identidade da conexão antes de qualquer limpeza de credenciais.
    // Um telefone incorreto ou falha no lookup nunca pode apagar uma sessão existente.
    let configuredPhone;
    try {
      configuredPhone = await this.runtime.getConfiguredPhone(this.connectionId);
    } catch (error) {
      if (error instanceof PairingError) throw error;
      logPairingStageFailure(this.logger, this.connectionId, "get_configured_phone",
        error?.code === "identity_unavailable" && error.cause ? error.cause : error);
      throw new PairingError(
        "identity_lookup_failed",
        "Não foi possível confirmar o número cadastrado para esta conexão.",
        503,
      );
    }

    if (!ownerIdentityMatchesPhone([`${phone}@s.whatsapp.net`], configuredPhone)) {
      throw new PairingError(
        "phone_mismatch",
        "O telefone informado não corresponde ao número cadastrado para esta conexão. Atualize o cadastro ou use a conexão correta.",
        400,
      );
    }

    const currentlyConnected = Boolean(this.socket?.user);
    const diskState = !this.authState ? await this.inspect() : null;
    const alreadyRegistered = Boolean(
      this.registered ||
      this.authState?.creds?.registered === true ||
      diskState?.registered === true,
    );
    const sessionInvalidated = Boolean(
      this.loggedOut ||
      this.identityRejected ||
      diskState?.loggedOut ||
      diskState?.identityRejected,
    );

    // Preserva SEMPRE sessões registradas válidas (mesmo desconectadas) e a sessão
    // principal (`this.legacy`). `forceReset` só pode limpar uma sessão secundária
    // desconectada que já tenha sido explicitamente invalidada (logout / divergência).
    const canResetInvalidatedSecondary = Boolean(
      forceReset && !currentlyConnected && !this.legacy && sessionInvalidated,
    );

    if (alreadyRegistered && !canResetInvalidatedSecondary) {
      throw new PairingError(
        "session_already_registered",
        "Este número já possui uma sessão WhatsApp registrada. Use reconectar para restabelecer a sessão existente ou redefinir a sessão para parear novamente.",
        409,
      );
    }

    if (alreadyRegistered && canResetInvalidatedSecondary) {
      await this.clearSessionAuthForPairing({ allowRegistered: true });
    }

    // Um pareamento explícito supersede estado e marcadores antigos de desconexão /
    // logout / identidade divergente sem exigir clique manual em "Reconectar" antes.
    this.disabled = false;
    this.loggedOut = false;
    this.identityRejected = false;
    await this.removeMarker(SESSION_MARKERS.disabled);
    await this.removeMarker(SESSION_MARKERS.loggedOut);
    await this.removeMarker(SESSION_MARKERS.identityRejected);

    const reusable = pairingCodeReusable({
      state: this.codeState,
      phone,
      now: Date.now(),
      cooldownMs: PAIRING_CODE_COOLDOWN_MS,
    });
    if (reusable && this.socket && !this.socket.ended) {
      return { ...reusable, connectionId: this.connectionId, reused: true };
    }

    // Se havia tentativa anterior não registrada com `creds.me` parcial em disco ou memória,
    // limpa antes de abrir o socket para que `validateConnection()` execute registro limpo.
    const hasPoisonedPartialCreds =
      (this.authState?.creds?.registered !== true && Boolean(this.authState?.creds?.me)) ||
      (!this.socket && Boolean(diskState?.hasCredentials) && diskState?.registered !== true);
    if (hasPoisonedPartialCreds) {
      await this.clearSessionAuthForPairing();
    }

    if (!this.socket || !this.socketPairingReady) {
      await this.connect();
    }

    // O socket pode ter carregado credenciais registradas ao conectar (ex.:
    // sessão restaurada em paralelo). Nunca apagar credenciais registradas válidas aqui.
    if (this.registered || this.authState?.creds?.registered === true) {
      throw new PairingError(
        "session_already_registered",
        "Este número já possui uma sessão WhatsApp registrada. Use reconectar para restabelecer a sessão existente ou redefinir a sessão para parear novamente.",
        409,
      );
    }

    const waitBudgetMs = this.socket?.ws ? PAIRING_SOCKET_REAL_WAIT_MS : PAIRING_SOCKET_WAIT_MS;
    let socket = this.socket?.requestPairingCode && this.socketPairingReady
      ? this.socket
      : await this.waitForPairingSocket(waitBudgetMs);

    if (this.authState?.creds?.registered !== true && this.authState?.creds?.me) {
      const reset = await this.clearSessionAuthForPairing();
      if (!reset) {
        throw new PairingError(
          "partial_reset_failed",
          "Não foi possível limpar a tentativa de pareamento anterior. Use redefinir sessão para recuperação manual.",
          503,
        );
      }
      await this.connect();
      socket = await this.waitForPairingSocket(waitBudgetMs);
      if (!socket) {
        throw new PairingError(
          "socket_not_ready",
          "A conexão limpa ainda está iniciando. Tente novamente em alguns segundos.",
          503,
        );
      }
    }

    if (!socket) {
      throw new PairingError(
        "socket_not_ready",
        "O serviço WhatsApp ainda está conectando. Aguarde alguns segundos e tente novamente.",
        503,
      );
    }

    let code;
    try {
      code = await promiseWithTimeout(socket.requestPairingCode(phone), PAIRING_REQUEST_TIMEOUT_MS);
    } catch (error) {
      const canRetryRealSocket =
        Boolean(socket?.ws) &&
        !this.stopping &&
        !this.registered &&
        this.authState?.creds?.registered !== true;

      if (canRetryRealSocket) {
        logPairingStageFailure(this.logger, this.connectionId, "request_pairing_code_retry", error);
        await this.clearSessionAuthForPairing().catch(() => {});
        await this.connect();
        const retrySocket = await this.waitForPairingSocket(PAIRING_SOCKET_REAL_WAIT_MS);
        if (retrySocket) {
          try {
            code = await promiseWithTimeout(retrySocket.requestPairingCode(phone), PAIRING_REQUEST_TIMEOUT_MS);
          } catch (retryError) {
            logPairingStageFailure(this.logger, this.connectionId, "request_pairing_code", retryError);
            await this.clearSessionAuthForPairing().catch(() => {});
            throw new PairingError(
              "pairing_request_failed",
              "Não foi possível gerar o código de pareamento agora. Tente novamente.",
              502,
            );
          }
        } else {
          logPairingStageFailure(this.logger, this.connectionId, "request_pairing_code", error);
          throw new PairingError(
            "pairing_request_failed",
            "Não foi possível gerar o código de pareamento agora. Tente novamente.",
            502,
          );
        }
      } else {
        // Issue #27: diferencia timeout do stanza, socket fechado e erro do WA.
        logPairingStageFailure(this.logger, this.connectionId, "request_pairing_code", error);
        if (this.authState?.creds?.registered !== true && this.authState?.creds?.me) {
          await this.clearSessionAuthForPairing().catch(() => {});
        }
        throw new PairingError(
          "pairing_request_failed",
          "Não foi possível gerar o código de pareamento agora. Tente novamente.",
          502,
        );
      }
    }
    if (typeof code !== "string" || code.trim() === "") {
      throw new PairingError(
        "pairing_code_missing",
        "O WhatsApp não devolveu um código de pareamento.",
        502,
      );
    }

    const generatedAt = Date.now();
    const expiresAt = generatedAt + PAIRING_CODE_TTL_MS;
    this.codeState = { phone, code, generatedAt, expiresAt };
    this.codeTimer = setTimeout(() => {
      this.codeState = null;
    }, PAIRING_CODE_TTL_MS);
    // Timers de estado não devem impedir o encerramento do processo.
    this.codeTimer.unref?.();
    this.runtime.metrics.pairingCodes += 1;
    return {
      code,
      expiresInSeconds: Math.ceil(PAIRING_CODE_TTL_MS / 1000),
      connectionId: this.connectionId,
      reused: false,
    };
  }

  async disconnect() {
    this.invalidateConfiguredIdentity();
    this.disabled = true;
    this.loggedOut = false;
    this.identityRejected = false;
    this.conflictPaused = false;
    this.lifecycleState = SESSION_STATES.DISCONNECTED;
    this.reconnectAttempts = 0;
    clearTimeout(this.codeTimer);
    this.clearPairingCode();
    this.clearReconnectTimer();
    this.clearStableOpenTimer();

    const socket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.disposeSocket(socket, "WhatsApp connection disconnected by operator");
    await this.releaseLease();

    // Never remove credentials here: disconnect is not delete.
    await this.writeMarker(SESSION_MARKERS.disabled);
    await this.setStatus("disconnected");

    return {
      connectionId: this.connectionId,
      status: "disconnected",
      credentialsPreserved: await this.hasCredentials(),
    };
  }

  async reconnect() {
    if (this.stopping) {
      throw new PairingError("service_stopping", "O serviço está reiniciando. Tente novamente em alguns segundos.", 503);
    }
    this.invalidateConfiguredIdentity();
    this.disabled = false;
    this.loggedOut = false;
    this.identityRejected = false;
    this.corrupted = false;
    this.badSessionCount = 0;
    this.conflictPaused = false;
    this.reconnectAttempts = 0;
    this.lastCloseCode = null;
    await this.removeMarker(SESSION_MARKERS.disabled);
    await this.removeMarker(SESSION_MARKERS.loggedOut);
    await this.removeMarker(SESSION_MARKERS.identityRejected);
    await this.removeMarker(SESSION_MARKERS.corrupted);
    if (this.socket) {
      const previous = this.socket;
      this.socket = null;
      this.disposeSocket(previous, "WhatsApp reconnect requested");
    }
    await this.setStatus("pending");
    const socket = await this.connect();
    return {
      connectionId: this.connectionId,
      accepted: true,
      connected: Boolean(socket?.user),
      registered: this.registered,
    };
  }

  async reset({ confirm = false } = {}) {
    if (this.connecting || this.authResetInProgress) {
      throw new PairingError(
        "service_busy",
        "O serviço está iniciando ou reiniciando. Tente novamente em alguns segundos.",
        409,
      );
    }
    const diskState = !this.authState ? await this.inspect() : null;
    const registered = Boolean(
      this.authState?.creds?.registered ||
      this.registered ||
      diskState?.registered === true,
    );
    const connected = Boolean(this.socket?.user);
    if (requiresResetConfirmation({ registered, connected, confirm })) {
      throw new PairingError(
        "reset_confirmation_required",
        "A sessão WhatsApp está registrada e conectada. Envie confirm:true para autorizar o reset.",
        409,
      );
    }

    this.invalidateConfiguredIdentity();
    const previous = this.socket;
    const previousAuthState = this.authState;
    this.authResetInProgress = true;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.registered = false;
    this.identityRejected = false;
    this.loggedOut = false;
    this.corrupted = false;
    this.badSessionCount = 0;
    this.conflictPaused = false;
    this.lifecycleState = SESSION_STATES.DISCONNECTED;
    this.disabled = false;
    this.reconnectAttempts = 0;
    this.lastCloseCode = null;
    this.clearPairingCode();
    this.clearReconnectTimer();
    this.clearStableOpenTimer();
    try {
      this.disposeSocket(previous, "Manual WhatsApp authentication reset");
      await this.clearAuthDirectory();
      await this.removeMarker(SESSION_MARKERS.loggedOut);
      await this.removeMarker(SESSION_MARKERS.disabled);
      await this.removeMarker(SESSION_MARKERS.identityRejected);
      await this.removeMarker(SESSION_MARKERS.corrupted);
      await this.setStatus("pending");
    } catch {
      const diskRegistered = await this.readRegisteredFlag();
      this.registered = diskRegistered === null ? registered : diskRegistered === true;
      if (this.registered && previousAuthState) {
        this.authState = previousAuthState;
      }
      this.logger.error("Manual WhatsApp authentication reset failed.", {
        connectionId: this.connectionId,
      });
      throw new PairingError("auth_reset_failed", "Não foi possível reiniciar o estado de autenticação.", 500);
    } finally {
      this.authResetInProgress = false;
    }
    void this.connect().catch(() => {
      this.logger.error("WhatsApp reconnect after manual reset failed.", {
        connectionId: this.connectionId,
      });
      this.scheduleReconnect();
    });
    return { connectionId: this.connectionId, accepted: true };
  }

  /**
   * Envia texto pela SESSÃO desta conexão e persiste a mensagem outbound antes
   * de confirmar o aceite. Nunca usa o socket de outra conta: o chamador só
   * chega aqui depois que o runtime resolveu a sessão pelo connectionId.
   * A persistência é idempotente: o listener messages.upsert também recebe o
   * evento com requestId e a RPC deduplica por (conversation_id,
   * external_message_id).
   *
   * Destino tipado: aceita string de telefone (individual, contrato legado) ou
   * objeto `{ type, jid, phone? }` (individual | group | broadcast). O JID
   * canônico é o usado no disparo; grupos/listas não têm telefone de cliente.
   */
  async sendText(destination, text, options = {}, onDelivered, onSendInvoked) {
    if (this.stopping) {
      throw new PairingError("service_stopping", "O serviço está reiniciando. Tente novamente em alguns segundos.", 503);
    }
    if (this.disabled) {
      throw new PairingError(
        "connection_disabled",
        "Esta conexão está desconectada. Reconecte antes de enviar mensagens.",
        409,
      );
    }
    if (!this.socket?.user) {
      throw new PairingError(
        "session_not_connected",
        "A conta WhatsApp selecionada não está conectada e verificada.",
        409,
      );
    }

    const target = normalizeSendTarget(destination);
    if (!target) {
      throw new PairingError(
        "invalid_send_request",
        "Informe um destinatário válido: telefone individual, JID de grupo (@g.us) ou de lista de transmissão (@broadcast).",
        400,
      );
    }
    const phone = target.phone ?? null;
    const jid = target.jid;

    const requestId = options?.requestId ?? null;
    const markUnknown = async (reason) => {
      if (requestId === null || typeof this.supabase?.markOutboundRequestUnknown !== "function") return;
      await this.supabase
        .markOutboundRequestUnknown(this.connectionId, requestId, "text", reason)
        .catch(() => {});
    };
    const isForwarded = options?.isForwarded === true;
    const forwardedFromMessageId = options?.forwardedFromMessageId ?? null;
    const repliedToMessageId = options?.repliedToMessageId ?? null;

    if (requestId !== null) {
      if (
        typeof requestId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
      ) {
        throw new PairingError("invalid_text_request", "Identificador de envio inválido.", 400);
      }
      if (
        forwardedFromMessageId !== null &&
        (typeof forwardedFromMessageId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(forwardedFromMessageId))
      ) {
        throw new PairingError("invalid_text_request", "Identificador de origem inválido.", 400);
      }
      if (
        repliedToMessageId !== null &&
        (typeof repliedToMessageId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repliedToMessageId))
      ) {
        throw new PairingError("invalid_text_request", "Identificador de resposta inválido.", 400);
      }
      if (typeof this.supabase?.claimOutboundTextRequest === "function") {
        // O JID canônico é a identidade do destino para todos os tipos
        // (individual/group/broadcast); telefone só existe para individual.
        const requestHash = createHash("sha256")
          .update(jid)
          .update(Buffer.from([0]))
          .update(text)
          .update(Buffer.from([0]))
          .update(isForwarded ? "forwarded" : "direct")
          .update(Buffer.from([0]))
          .update(forwardedFromMessageId ?? "")
          .update(Buffer.from([0]))
          .update(repliedToMessageId ?? "")
          .digest("hex");

        const contentSha256 = createHash("sha256").update(text.trim(), "utf8").digest("hex");
        let claim;
        try {
          claim = await this.supabase.claimOutboundTextRequest(this.connectionId, requestId, requestHash, {
            targetJid: jid,
            contentSha256,
          });
        } catch {
          throw new PairingError(
            "text_idempotency_unavailable",
            "Não foi possível proteger este envio contra duplicidade. Tente novamente mais tarde.",
            503,
          );
        }
        if (claim?.payloadMismatch === true) {
          throw new PairingError(
            "text_request_payload_mismatch",
            "Esta chave de envio já foi usada com outra mensagem.",
            409,
          );
        }
        if (claim?.status === "sent" && typeof claim.messageId === "string") {
          if (isForwarded && typeof this.supabase?.markMessageForwarded === "function") {
            await this.supabase
              .markMessageForwarded(this.connectionId, jid, claim.messageId, forwardedFromMessageId)
              .catch(() => {});
          }
          if (repliedToMessageId && typeof this.supabase?.markMessageReplied === "function") {
            await this.supabase
              .markMessageReplied(this.connectionId, jid, claim.messageId, repliedToMessageId)
              .catch(() => {});
          }
          return {
            messageId: claim.messageId,
            conversationPhone: phone ? `+${phone}` : null,
            duplicate: true,
          };
        }
        if (claim?.claimed !== true) {
          const inProgressError = new PairingError(
            "text_request_in_progress",
            claim?.status === "unknown"
              ? "Envio com confirmação pendente pelo WhatsApp. Confira a conversa antes de tentar novamente."
              : "Esta mensagem já está sendo processada. Confira a conversa antes de tentar novamente.",
            409,
          );
          inProgressError.details = { outcomeState: claim?.status === "unknown" ? "unknown" : "pending" };
          throw inProgressError;
        }
      }
    }

    const messagePayload = isForwarded
      ? { text, contextInfo: { isForwarded: true, forwardingScore: 1 } }
      : { text };

    // WhatsApp quote keys use external stanza IDs, not the database UUID
    // (repliedToMessageId). The API validates the source row and forwards its
    // canonical WhatsApp key metadata. For legacy rows without an external ID,
    // retain the internal reply relation but send without a quote.
    let sendOptions;
    const quote = options?.quotedMessage;
    const quoteId =
      typeof quote?.externalMessageId === "string" ? quote.externalMessageId.trim() : "";
    const quoteType = quote?.messageType;
    const quoteParticipant =
      typeof quote?.senderJid === "string" && quote.senderJid.trim()
        ? quote.senderJid.trim()
        : null;
    const quoteFromMe = quote?.fromMe === true;
    const groupQuoteMissingParticipant = jid.endsWith("@g.us") && !quoteFromMe && !quoteParticipant;

    let quotedContent = null;
    if (quoteType === "text" && typeof quote?.content === "string" && quote.content.length > 0) {
      quotedContent = { conversation: quote.content };
    } else if (quoteType === "image") {
      quotedContent = {
        imageMessage: typeof quote?.content === "string" && quote.content
          ? { caption: quote.content }
          : {},
      };
    } else if (quoteType === "video") {
      quotedContent = {
        videoMessage: typeof quote?.content === "string" && quote.content
          ? { caption: quote.content }
          : {},
      };
    } else if (quoteType === "audio") {
      quotedContent = { audioMessage: {} };
    } else if (quoteType === "document") {
      quotedContent = {
        documentMessage: {
          ...(typeof quote?.content === "string" && quote.content ? { caption: quote.content } : {}),
          ...(typeof quote?.mediaFilename === "string" && quote.mediaFilename
            ? { fileName: quote.mediaFilename, title: quote.mediaFilename }
            : {}),
          ...(typeof quote?.mediaMimeType === "string" && quote.mediaMimeType
            ? { mimetype: quote.mediaMimeType }
            : {}),
        },
      };
    }

    if (repliedToMessageId && quoteId && quotedContent && !groupQuoteMissingParticipant) {
      sendOptions = {
        quoted: {
          key: {
            remoteJid: jid,
            id: quoteId,
            fromMe: quoteFromMe,
            ...(quoteParticipant ? { participant: quoteParticipant } : {}),
          },
          message: quotedContent,
        },
      };
    }

    let result;
    try {
      onSendInvoked?.();
      result = await promiseWithTimeout(
        sendOptions
          ? this.socket.sendMessage(jid, messagePayload, sendOptions)
          : this.socket.sendMessage(jid, messagePayload),
        30_000,
      );
    } catch (error) {
      // Só libera a chave se o erro provar explicitamente que nada foi
      // transmitido ao WhatsApp; quedas/timeouts após invocar sendMessage são
      // ambíguos e transitam para 'unknown' para evitar entrega dupla.
      if (requestId !== null) {
        if (error?.notTransmitted === true && typeof this.supabase?.releaseOutboundTextRequest === "function") {
          await this.supabase.releaseOutboundTextRequest(this.connectionId, requestId).catch(() => {});
        } else if (error?.notTransmitted !== true) {
          await markUnknown("transport_ambiguous");
        }
      }
      this.logger.warn("WhatsApp outbound message request failed or timed out.", {
        connectionId: this.connectionId,
      });
      const sendError = new PairingError(
        "send_failed",
        "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
        502,
      );
      sendError.details = { outcomeState: error?.notTransmitted === true ? "failed" : "unknown" };
      throw sendError;
    }

    const messageId = typeof result?.key?.id === "string" ? result.key.id : null;
    if (!messageId) {
      await markUnknown("message_id_missing");
      throw new PairingError(
        "send_message_id_missing",
        "O WhatsApp não confirmou o identificador da mensagem enviada.",
        502,
      );
    }

    const event = normalizeBaileysMessage(result);
    if (!event) {
      await markUnknown("message_normalization_failed");
      throw new PairingError(
        "send_persist_unverified",
        "A mensagem pode ter sido enviada, mas não foi possível confirmar sua persistência. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    if (onDelivered) {
      try { await onDelivered(event); } catch {
        await this.runtime.persistEvent(this, { ...event, is_forwarded: isForwarded || event.is_forwarded }, "live", null, "outbound", { textRequestId: requestId, forwardedFromMessageId }).catch(() => {});
        await markUnknown("receipt_write_failed");
        throw new PairingError("receipt_write_failed", "A mensagem pode ter sido enviada; confirmação local pendente. Não reenvie.", 503);
      }
    }

    // A camada externa pode já ter gravado um recibo outbound durável antes
    // de chamar o WhatsApp. Nesse contrato, responder após o recibo local
    // permite persistência remota assíncrona sem perder recuperação/idempotência.
    const deferPersistence = options?.deferPersistence === true && typeof onDelivered === "function";
    if (!deferPersistence) {
      try {
        // Clientes legados sem recibo local continuam aguardando a persistência.
        await this.runtime.persistEvent(this, { ...event, is_forwarded: isForwarded || event.is_forwarded }, "live", null, "outbound", { textRequestId: requestId, forwardedFromMessageId });
        this.runtime.metrics.outboundSent += 1;
      } catch (error) {
        this.runtime.metrics.outboundPersistFailures += 1;
        await markUnknown("persistence_failed");
        this.logger.warn(persistenceDiagnostic(this.connectionId, { ...event, source: "live" }, error, "outbound"),
          "Outbound WhatsApp message persistence failed; recovery pending.");
        throw new PairingError(
          "send_persist_failed",
          "A mensagem pode ter sido enviada, mas não foi possível confirmar sua gravação. Confira a conversa antes de tentar novamente.",
          502,
        );
      }
    }

    // Persiste a referência de reply de forma best-effort após o envio
    // confirmado, espelhando o markMessageForwarded da camada de forwarding.
    if (repliedToMessageId && typeof this.supabase?.markMessageReplied === "function") {
      await this.supabase
        .markMessageReplied(this.connectionId, jid, messageId, repliedToMessageId)
        .catch(() => {});
    }

    return { messageId, conversationPhone: event.customer_phone };
  }

  async sendMedia(destination, media) {
    if (this.stopping || this.disabled || !this.socket?.user) {
      throw new PairingError(
        this.stopping ? "service_stopping" : this.disabled ? "connection_disabled" : "session_not_connected",
        this.stopping
          ? "O serviço está reiniciando. Tente novamente em alguns segundos."
          : this.disabled
            ? "Esta conexão está desconectada. Reconecte antes de enviar mensagens."
            : "A conta WhatsApp selecionada não está conectada e verificada.",
        this.stopping ? 503 : 409,
      );
    }

    if (
      typeof media.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(media.requestId)
    ) {
      throw new PairingError("invalid_media_request", "Identificador de envio inválido.", 400);
    }

    const target = normalizeSendTarget(destination);
    if (!target) {
      throw new PairingError(
        "invalid_send_request",
        "Informe um destinatário válido: telefone individual, JID de grupo (@g.us) ou de lista de transmissão (@broadcast).",
        400,
      );
    }
    const phone = target.phone ?? null;
    const jid = target.jid;
    const isForwarded = media.isForwarded === true;
    const forwardedFromMessageId = media.forwardedFromMessageId ?? null;

    let claim;
    try {
      claim = await this.supabase.claimOutboundMediaRequest(
        this.connectionId,
        media.requestId,
        media.requestHash,
        { targetJid: jid },
      );
    } catch (error) {
      throw new PairingError(
        "media_idempotency_unavailable",
        error?.status === 404
          ? "O envio de arquivos e áudio aguarda a aplicação da migration 0032 no Supabase."
          : "Não foi possível proteger este envio contra duplicidade. Tente novamente mais tarde.",
        503,
      );
    }
    if (claim?.payloadMismatch === true) {
      throw new PairingError(
        "media_request_payload_mismatch",
        "Esta chave de envio já foi usada com outro arquivo ou legenda. Selecione o anexo novamente para criar um novo envio.",
        409,
      );
    }
    if (claim?.status === "sent" && typeof claim.messageId === "string") {
      let mediaStored = claim.mediaStored === true;
      if (!mediaStored) {
        try {
          await this.supabase.uploadMedia(
            this.connectionId,
            claim.messageId,
            media.buffer,
            {
              mimeType: media.mimeType,
              filename: media.filename,
              isGif: media.isGif === true,
              chatJid: jid,
            },
          );
          await this.supabase.completeOutboundMediaRequest(
            this.connectionId,
            media.requestId,
            claim.messageId,
            true,
          );
          mediaStored = true;
        } catch {
          mediaStored = false;
        }
      }
      if (isForwarded && typeof this.supabase?.markMessageForwarded === "function") {
        await this.supabase
          .markMessageForwarded(this.connectionId, jid, claim.messageId, forwardedFromMessageId)
          .catch(() => {});
      }
      return {
        messageId: claim.messageId,
        conversationPhone: phone ? `+${phone}` : null,
        mediaStored,
        duplicate: true,
      };
    }
    if (claim?.claimed !== true) {
      const inProgressError = new PairingError(
        "media_request_in_progress",
        claim?.status === "unknown"
          ? "Envio de anexo com confirmação pendente pelo WhatsApp. Confira a conversa antes de tentar novamente."
          : "Este anexo já está sendo processado. Confira a conversa antes de tentar enviá-lo novamente.",
        409,
      );
      inProgressError.details = { outcomeState: claim?.status === "unknown" ? "unknown" : "pending" };
      throw inProgressError;
    }

    const forwardContext = isForwarded
      ? { contextInfo: { isForwarded: true, forwardingScore: 1 } }
      : {};

    let content;
    if (media.kind === "image") {
      content = {
        image: media.buffer,
        mimetype: media.mimeType,
        caption: media.caption || undefined,
        ...forwardContext,
      };
    } else if (media.kind === "document") {
      content = {
        document: media.buffer,
        mimetype: media.mimeType,
        fileName: media.filename,
        caption: media.caption || undefined,
        ...forwardContext,
      };
    } else if (media.kind === "audio") {
      content = {
        audio: media.buffer,
        mimetype:
          media.ptt === true && media.mimeType === "audio/ogg"
            ? "audio/ogg; codecs=opus"
            : media.mimeType,
        ptt: media.ptt === true,
        ...forwardContext,
      };
    } else if (media.kind === "video") {
      content = {
        video: media.buffer,
        mimetype: media.mimeType,
        gifPlayback: media.isGif === true || undefined,
        caption: media.caption || undefined,
        ...forwardContext,
      };
    } else {
      throw new PairingError("unsupported_media_type", "Este tipo de arquivo não é suportado.", 415);
    }

    let result;
    try {
      result = await promiseWithTimeout(this.socket.sendMessage(jid, content), 60_000);
    } catch (error) {
      // Quedas de socket ou timeouts após invocar sendMessage são ambíguos:
      // o Baileys pode já ter transmitido os bytes ao WhatsApp. Preservamos a
      // reivindicação pendente para impedir entrega duplicada; só liberamos
      // quando o erro comprovar explicitamente ausência de transmissão.
      if (error?.notTransmitted === true) {
        await this.supabase.releaseOutboundMediaRequest(this.connectionId, media.requestId).catch(() => {});
      } else if (typeof this.supabase?.markOutboundRequestUnknown === "function") {
        await this.supabase
          .markOutboundRequestUnknown(this.connectionId, media.requestId, "media", "transport_ambiguous")
          .catch(() => {});
      }
      this.logger.warn("WhatsApp outbound media request failed or timed out.", {
        connectionId: this.connectionId,
        mediaType: media.kind,
      });
      const mediaSendError = new PairingError(
        "send_media_failed",
        "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
        502,
      );
      mediaSendError.details = { outcomeState: error?.notTransmitted === true ? "failed" : "unknown" };
      throw mediaSendError;
    }

    const messageId = typeof result?.key?.id === "string" ? result.key.id : null;
    const event = normalizeBaileysMessage(result);
    if (!messageId || !event) {
      throw new PairingError(
        "send_media_persist_unverified",
        "A mídia pode ter sido enviada, mas não foi possível confirmar sua gravação. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    try {
      await this.runtime.persistEvent(this, { ...event, is_forwarded: isForwarded || event.is_forwarded }, "live", {
        buffer: media.buffer,
        metadata: { mimeType: media.mimeType, filename: media.filename, isGif: media.isGif === true, chatJid: event.chat_jid ?? jid },
      }, "outbound", { mediaRequestId: media.requestId, forwardedFromMessageId });
      this.runtime.metrics.outboundSent += 1;
    } catch (error) {
      this.runtime.metrics.outboundPersistFailures += 1;
      this.logger.warn(persistenceDiagnostic(this.connectionId, event, error, "outbound"), "Delivered media awaiting durable reconciliation; never resend.");
      throw new PairingError("send_media_persist_failed", "A mídia pode ter sido enviada; gravação/arquivo pendente de recuperação. Não reenvie.", 502);
    }
    return { messageId, conversationPhone: event.customer_phone, mediaStored: true };
  }

  status() {
    return {
      connectionId: this.connectionId,
      legacy: this.legacy,
      lifecycleState: this.lifecycleState,
      connected: Boolean(this.socket?.user),
      registered: Boolean(this.authState?.creds?.registered || this.registered),
      ready: Boolean(this.socket && !this.registered),
      lastCloseCode: this.lastCloseCode,
      reconnectAttempts: this.reconnectAttempts,
      pairingPending: Boolean(this.codeState && this.codeState.expiresAt > Date.now()),
      explicitlyDisconnected: this.disabled,
      loggedOut: this.loggedOut,
      identityRejected: this.identityRejected,
      corrupted: this.corrupted,
      conflictPaused: this.conflictPaused,
      leaseEpoch: this.leaseEpoch,
      lastConnectedAt: this.lastConnectedAt,
      historyMessages: this.historyMessages,
      liveMessages: this.liveMessages,
    };
  }

  async shutdown() {
    this.stopping = true;
    this.invalidateConfiguredIdentity();
    this.clearReconnectTimer();
    this.clearStableOpenTimer();
    clearTimeout(this.codeTimer);
    this.clearPairingCode();
    await this.flushCredsSave();
    const active = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.disposeSocket(active);
    await this.releaseLease();
  }
}

/**
 * Orquestra N sessões isoladas. Mantém as rotas legadas funcionando para a
 * conexão configurada por `WHATSAPP_CONNECTION_ID`, cujo diretório de
 * autenticação continua sendo a raiz do volume (preserva o número principal).
 */
export class MultiSessionRuntime {
  constructor({
    config,
    supabase,
    logger = naiveLogger(),
    makeSocket = makeWASocket,
    fsOps = defaultFsOps,
    resolveVersion = null,
    downloadMedia = downloadMediaMessage,
    identityNow = Date.now,
  }) {
    this.config = config;
    this.instanceId =
      config?.instanceId ||
      process.env.WHATSAPP_INSTANCE_ID?.trim() ||
      `runtime:${process.pid}:${createHash("sha256").update(String(config?.authDir ?? "")).digest("hex").slice(0, 8)}`;
    this.identityNow = identityNow;
    this.supabase = supabase;
    this.logger = logger;
    this.makeSocket = makeSocket;
    this.fsOps = fsOps;
    this.resolveVersionImpl = resolveVersion;
    this.downloadMedia = downloadMedia;
    this.mediaQueue = [];
    this.activeMediaDownloads = 0;
    // Exclusão definitiva: conexões travadas (em purga, purga incompleta ou
    // já purgadas neste processo) nunca recebem sessão, ingestão nem envio.
    this.activeMediaByConnection = new Map();
    this.purgeRuns = new Map();
    this.purgeLocked = new Set();
    this.purgedConnections = new Set();
    this.customerProfileCache = new Map();
    this.diagnosticLogRateLimit = createDiagnosticRateLimiter({ intervalMs: 60_000, maxKeys: 500 });
    this.sessions = new Map();
    this.stopping = false;
    this.versionPromise = null;
    this.versionCachedAt = 0;
    this.journal = new IngestionJournal({
      directory: `${config.authDir}/.ingestion`,
      managed: (id) => this.isManaged(id) && !this.isPurgeLocked(id),
      process: (payload) => this.processJournalRecord(payload),
      onFailure: (payload, error) => {
        const diagnostic = persistenceDiagnostic(payload.connectionId, payload.event, error, payload.origin);
        const key = [
          "persistence",
          diagnostic.connection,
          diagnostic.origin,
          diagnostic.messageType,
          diagnostic.reason,
          diagnostic.rpcStatus ?? "none",
        ].join(":");
        const rate = this.diagnosticLogRateLimit(key);
        if (rate.allowed) {
          this.logger.warn({
            ...diagnostic,
            durable: true,
            suppressedSinceLastLog: rate.suppressed,
          }, "WhatsApp persistence deferred; original event retained.");
        }
      },
    });
    this.outboundReceipts = new IngestionJournal({ directory: `${config.authDir}/.outbound`, process: async () => {} });
    this.unknownReceiptIndex = new Map();
    this.metrics = {
      reconnects: 0,
      sessionConflicts: 0,
      leaseConflicts: 0,
      leaseFenced: 0,
      badSessionCloses: 0,
      credsRestoredFromBackup: 0,
      credsSaveFailures: 0,
      zombieSocketsRecovered: 0,
      ingestionSucceeded: 0,
      ingestionFailed: 0,
      ingestionSkipped: 0,
      protocolControlIgnored: 0,
      messageMutationsApplied: 0,
      deliveryStatusUpdates: 0,
      outboundUnknownOutcomes: 0,
      outboundEchoReconciled: 0,
      historyBatches: 0,
      historyRecoveryRequests: 0,
      historyMessagesReceived: 0,
      contactsReceived: 0,
      contactSyncBatches: 0,
      contactNamesUpdated: 0,
      contactSyncFailed: 0,
      liveBatches: 0,
      liveMessagesReceived: 0,
      liveNotifyBatches: 0,
      liveAppendBatches: 0,
      liveFromMeMessages: 0,
      liveInboundMessages: 0,
      liveRequestIdBatches: 0,
      liveRequestIdFromMeMessages: 0,
      outboundSent: 0,
      outboundPersistFailures: 0,
      lastUpsertAt: null,
      lastUpsertType: null,
      lastUpsertCount: 0,
      lastUpsertFromMeCount: 0,
      lastUpsertRequestId: false,
      lastIngestionAt: null,
      lastConnectedAt: null,
      pairingCodes: 0,
      restoreSkipped: 0,
      mediaQueued: 0,
      mediaDownloaded: 0,
      mediaDownloadFailed: 0,
      mediaDownloadSkipped: 0,
    };
    this.mediaCleanupTimer = null;
    this.outboundReceiptsTimer = null;
    this.sessionWatchdogTimer = null;
  }

  async resolveVersion() {
    if (this.resolveVersionImpl) return this.resolveVersionImpl();
    const expired = this.versionCachedAt > 0 && Date.now() - this.versionCachedAt > VERSION_CACHE_TTL_MS;
    if (!this.versionPromise || expired) {
      this.versionCachedAt = Date.now();
      this.versionPromise = resolveWhatsAppVersion({
        fetchLiveVersion: fetchLatestWaWebVersion,
        fetchBaileysVersion: fetchLatestBaileysVersion,
        logger: this.logger,
      });
    }
    return this.versionPromise;
  }

  /** Uma conexão só pode ser gerenciada por um deployment (evita split-brain). */
  isManaged(connectionId) {
    if (!isConnectionId(connectionId)) return false;
    const allowlist = this.config.managedConnectionIds ?? [];
    if (allowlist.length === 0) return true;
    return allowlist.includes(connectionId) || connectionId === this.config.connectionId;
  }

  authDirFor(connectionId) {
    return resolveAuthDir(
      this.config.authDir,
      connectionId,
      this.config.connectionId ?? null,
      { probe: this.fsOps.existsSync },
    );
  }

  /**
   * Valida e entrega a solicitação de envio para a SESSÃO correta.
   *
   * `getSession` já impede IDs inválidos, conexões fora do escopo do
   * deployment e cria a sessão isolada quando necessário — nunca uma sessão
   * emprestada de outra conexão. A validação do destino/texto acontece aqui
   * para que tanto `/send` quanto `/connections/<id>/send` compartilhem o
   * mesmo contrato.
   *
   * Destino tipado: `phone` (string, individual legado) ou `options.target`
   * (`{ type, jid, phone? }`, individual | group | broadcast). O destino
   * normalizado é repassado à sessão.
   */
  async send(connectionId, phone, text, options = {}) {
    const message = typeof text === "string" ? text.replace(/\u0000/g, "").trim() : "";
    // Destino tipado explícito (grupos/listas) ou telefone individual legado.
    const target = options.target !== undefined
      ? normalizeSendTarget(options.target)
      : normalizeSendTarget(phone);
    if (
      !isConnectionId(connectionId) ||
      !target ||
      !message ||
      message.length > 4096
    ) {
      throw new PairingError(
        "invalid_send_request",
        "Informe uma conexão, destinatário e mensagem válidos.",
        400,
      );
    }
    const session = this.getSession(connectionId);
    if (options.requestId !== undefined && !isConnectionId(options.requestId)) {
      throw new PairingError("invalid_request_id", "Identificador de envio inválido.", 400);
    }
    // Legacy clients without a request ID keep their existing contract. New
    // web clients ALWAYS supply a stable key, retained on ambiguous failures.
    if (!options.requestId) {
      const outcome = await session.sendText(target, message, options);
      return { connectionId: session.connectionId, ...outcome };
    }
    const id = journalId(connectionId, options.requestId);
    // O JID canônico identifica o destino para todos os tipos; telefone só
    // existe para individual. A chave do recibo nunca depende de telefone.
    const hash = journalId(connectionId, target.jid, message, options.isForwarded === true, options.forwardedFromMessageId ?? null, options.repliedToMessageId ?? null);
    const contentSha256 = createHash("sha256").update(message, "utf8").digest("hex");
    const receipts = this.outboundReceipts;
    await receipts.init();
    return receipts.locked(id, async () => {
      let receipt = await receipts.read(id);
      if (receipt && receipt.hash !== hash) throw new PairingError("request_payload_mismatch", "Esta chave já foi usada para outra mensagem.", 409);
      if (receipt?.event) {
        if (receipt.state !== "persisted") {
          await this.persistEvent(session, receipt.event, "live", null, "outbound", receipt.completion);
          await receipts.write(id, { ...receipt, state: "persisted" });
        }
        if (options.isForwarded === true && this.supabase.markMessageForwarded) {
          await this.supabase.markMessageForwarded(connectionId, receipt.event.chat_jid, receipt.event.external_message_id, options.forwardedFromMessageId ?? null);
        }
        if (options.repliedToMessageId && this.supabase.markMessageReplied) {
          await this.supabase.markMessageReplied(connectionId, receipt.event.chat_jid, receipt.event.external_message_id, options.repliedToMessageId);
        }
        return { connectionId, messageId: receipt.event.external_message_id, conversationPhone: receipt.event.customer_phone, duplicate: true };
      }
      if (receipt) {
        const pendingErr = new PairingError(
          "send_pending",
          "Envio pendente de confirmação. Não reenvie; confira o histórico.",
          409,
        );
        pendingErr.details = { outcomeState: receipt.state === "unknown" ? "unknown" : "pending" };
        throw pendingErr;
      }
      if (session.stopping || session.disabled || !session.socket?.user) {
        throw new PairingError("session_not_connected", "A conexão não está disponível para um novo envio.", 409);
      }
      receipt = {
        connectionId,
        requestId: options.requestId,
        targetJid: target.jid,
        contentSha256,
        hash,
        state: "sending",
        createdAt: new Date().toISOString(),
      };
      await receipts.write(id, receipt); // Durable claim BEFORE contacting WhatsApp.
      // The callback below durably stores the WhatsApp message ID/event before
      // this request is allowed to return. The DB insert then runs from the
      // encrypted ingestion journal in the background.
      const sendOptions = options.isForwarded === true
        ? { ...options, deferPersistence: true }
        : { ...options, requestId: undefined, deferPersistence: true };
      let outcome;
      let invoked = false;
      try {
        outcome = await session.sendText(target, message, sendOptions, async (event) => {
          receipt = {
            ...receipt,
            state: "delivered",
            event: { ...event, is_forwarded: options.isForwarded === true || event.is_forwarded },
            completion: options.isForwarded === true
              ? { textRequestId: options.requestId, forwardedFromMessageId: options.forwardedFromMessageId ?? null }
              : null,
          };
          await receipts.write(id, receipt);
        }, () => { invoked = true; });
      } catch (error) {
        if (!invoked) {
          // Preflight failed (e.g. 0033 missing) BEFORE socket.sendMessage.
          // It is safe to release only this local claim and retry later.
          await unlink(receipts.path(id));
          await receipts.syncDirectory();
        } else {
          const unknownReceipt = {
            ...receipt,
            state: "unknown",
            updatedAt: new Date().toISOString(),
          };
          await receipts.write(id, unknownReceipt).catch(() => {});
          this.registerUnknownOutboundReceipt(id, unknownReceipt);
          this.metrics.outboundUnknownOutcomes += 1;
        }
        throw error;
      }
      if (!receipt?.event) {
        throw new PairingError(
          "send_receipt_missing",
          "O WhatsApp confirmou o envio, mas o recibo local não ficou disponível. Confira a conversa antes de tentar novamente.",
          503,
        );
      }
      try {
        await this.stageOutboundReceipt(session, id, receipt);
      } catch (error) {
        this.metrics.outboundPersistFailures += 1;
        this.logger.warn(persistenceDiagnostic(connectionId, { ...receipt.event, source: "live" }, error, "outbound"),
          "Outbound message receipt is durable, but its database journal could not be staged.");
        throw new PairingError(
          "send_persist_failed",
          "A mensagem pode ter sido enviada; a gravação foi preservada para recuperação. Confira a conversa antes de tentar novamente.",
          502,
        );
      }
      this.metrics.outboundSent += 1;
      return { connectionId, ...outcome };
    });
  }

  async sendMedia(connectionId, phone, input) {
    // Destino tipado explícito (grupos/listas) ou telefone individual legado.
    const target = input?.target !== undefined
      ? normalizeSendTarget(input.target)
      : normalizeSendTarget(phone);
    if (
      !isConnectionId(connectionId) ||
      !target ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        String(input?.requestId ?? ""),
      )
    ) {
      throw new PairingError("invalid_send_request", "Informe uma conexão e um destinatário válidos.", 400);
    }
    const session = this.getSession(connectionId);
    if (session.stopping || session.disabled || !session.socket?.user) {
      throw new PairingError(
        session.stopping ? "service_stopping" : session.disabled ? "connection_disabled" : "session_not_connected",
        session.stopping
          ? "O serviço está reiniciando. Tente novamente em alguns segundos."
          : session.disabled
            ? "Esta conexão está desconectada. Reconecte antes de enviar mensagens."
            : "A conta WhatsApp selecionada não está conectada e verificada.",
        session.stopping ? 503 : 409,
      );
    }
    let buffer;
    try {
      const rawBase64 = String(input?.base64 ?? "");
      buffer = Buffer.from(rawBase64, "base64");
      if (buffer.toString("base64").replace(/=+$/, "") !== rawBase64.replace(/=+$/, "")) {
        throw new Error("invalid_base64");
      }
      let metadata = validateOutboundMedia({
        buffer,
        mimeType: input?.mimeType,
        filename: input?.filename,
      });
      const caption =
        typeof input?.caption === "string"
          ? input.caption.replace(/\u0000/g, "").trim().slice(0, 1024)
          : "";
      const isForwarded = input?.isForwarded === true;
      const forwardedFromMessageId =
        typeof input?.forwardedFromMessageId === "string" && input.forwardedFromMessageId
          ? input.forwardedFromMessageId
          : null;
      if (
        forwardedFromMessageId !== null &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(forwardedFromMessageId)
      ) {
        throw new Error("invalid_forward_source");
      }
      const hashBuilder = createHash("sha256")
        .update(target.jid)
        .update(Buffer.from([0]))
        .update(buffer)
        .update(Buffer.from([0]))
        .update(metadata.mimeType)
        .update(Buffer.from([0]))
        .update(metadata.filename)
        .update(Buffer.from([0]))
        .update(caption)
        .update(Buffer.from([0]))
        .update(input?.ptt === true ? "ptt" : "file");
      if (isForwarded) {
        hashBuilder
          .update(Buffer.from([0]))
          .update("forwarded")
          .update(Buffer.from([0]))
          .update(forwardedFromMessageId ?? "");
      }
      const requestHash = hashBuilder.digest("hex");

      if (metadata.mimeType === "audio/webm") {
        buffer = await transcodeWebmToOgg(buffer);
        metadata = {
          ...metadata,
          mimeType: "audio/ogg",
          extension: "ogg",
          filename: metadata.filename.replace(/\.webm$/i, ".ogg"),
          sizeBytes: buffer.length,
        };
      }
      if (
        input?.ptt === true &&
        (metadata.mimeType !== "audio/ogg" || !buffer.includes(Buffer.from("OpusHead")))
      ) {
        throw new Error("unsupported_voice_note_format");
      }
      const outcome = await session.sendMedia(target, {
        ...metadata,
        buffer,
        caption,
        ptt: input?.ptt === true,
        isGif: input?.isGif === true || metadata.mimeType === "image/gif",
        isForwarded,
        forwardedFromMessageId,
        requestId: input.requestId,
        requestHash,
      });
      return { connectionId: session.connectionId, ...outcome };
    } catch (error) {
      if (error instanceof PairingError) throw error;
      const code = typeof error?.message === "string" ? error.message : "";
      const known = new Set([
        "invalid_media_size",
        "unsupported_media_type",
        "media_mime_mismatch",
        "media_extension_mismatch",
        "unsupported_voice_note_format",
        "audio_transcoder_unavailable",
        "audio_transcode_timeout",
        "audio_transcode_too_large",
        "audio_transcode_failed",
        "audio_transcode_invalid_output",
      ]);
      const message = known.has(code) ? code : "invalid_media";
      const status = ["audio_transcoder_unavailable", "audio_transcode_timeout"].includes(message)
        ? 503
        : ["invalid_media_size", "audio_transcode_too_large"].includes(message)
          ? 413
          : message === "unsupported_media_type" ||
              message === "audio_transcode_failed" ||
              message === "audio_transcode_invalid_output" ||
              message === "unsupported_voice_note_format"
            ? 415
            : 400;
      const description = ["audio_transcoder_unavailable", "audio_transcode_timeout"].includes(message)
        ? "A conversão de áudio está temporariamente indisponível. Tente novamente."
        : ["invalid_media_size", "audio_transcode_too_large"].includes(message)
          ? "O arquivo deve ter até 25 MB."
          : message === "unsupported_media_type" ||
              message === "audio_transcode_failed" ||
              message === "audio_transcode_invalid_output" ||
              message === "unsupported_voice_note_format"
            ? "Formato de mídia não suportado."
            : "O arquivo não corresponde ao tipo declarado ou está inválido.";
      throw new PairingError(message, description, status);
    }
  }

  isPurgeLocked(connectionId) {
    return this.purgeLocked.has(connectionId) || this.purgedConnections.has(connectionId);
  }

  assertManageable(connectionId) {
    if (!isConnectionId(connectionId)) {
      throw new PairingError("invalid_connection_id", "Identificador de conexão inválido.", 400);
    }
    if (!this.config.multiSession && connectionId !== this.config.connectionId) {
      throw new PairingError(
        "connection_not_managed",
        "Este serviço está configurado para uma única conexão. Ative WHATSAPP_MULTI_SESSION para gerenciar várias.",
        409,
      );
    }
    if (!this.isManaged(connectionId)) {
      throw new PairingError(
        "connection_not_managed",
        "Esta conexão não é gerenciada por este deployment. Ajuste WHATSAPP_MANAGED_CONNECTION_IDS no serviço correto.",
        409,
      );
    }
  }

  getSession(connectionId) {
    if (!isConnectionId(connectionId)) {
      throw new PairingError("invalid_connection_id", "Identificador de conexão inválido.", 400);
    }
    if (this.isPurgeLocked(connectionId)) {
      throw new PairingError(
        "connection_deleting",
        this.purgedConnections.has(connectionId)
          ? "Esta conexão foi excluída definitivamente."
          : "Esta conexão está em exclusão definitiva e não aceita novas operações.",
        409,
      );
    }
    if (!this.config.multiSession && connectionId !== this.config.connectionId) {
      throw new PairingError(
        "connection_not_managed",
        "Este serviço está configurado para uma única conexão. Ative WHATSAPP_MULTI_SESSION para gerenciar várias.",
        409,
      );
    }
    if (!this.isManaged(connectionId)) {
      throw new PairingError(
        "connection_not_managed",
        "Esta conexão não é gerenciada por este deployment. Ajuste WHATSAPP_MANAGED_CONNECTION_IDS no serviço correto.",
        409,
      );
    }
    let session = this.sessions.get(connectionId);
    if (!session) {
      session = new WhatsAppSession({
        connectionId,
        authDir: this.authDirFor(connectionId),
        legacy: connectionId === this.config.connectionId,
        runtime: this,
        logger: this.logger.child?.({ connectionId }) ?? this.logger,
        supabase: this.supabase,
        fsOps: this.fsOps,
        makeSocket: this.makeSocket,
      });
      this.sessions.set(connectionId, session);
    }
    return session;
  }

  legacyConnectionId() {
    return this.config.connectionId ?? null;
  }

  /**
   * Decide quais sessões voltam sozinhas no boot. Sessão desconectada
   * explicitamente, inválida (logout) ou sem credenciais nunca é restaurada.
   */
  async restoreTargets() {
    let rows = [];
    let connectionListSucceeded = false;
    if (this.supabase?.listConnections) {
      try {
        const result = await this.supabase.listConnections();
        if (Array.isArray(result)) {
          rows = result;
          connectionListSucceeded = true;
        }
      } catch {
        this.logger.error("Could not list WhatsApp connections for restore.");
      }
    }
    const byId = new Map(rows.map((row) => [row.connection_id ?? row.id, row]));
    const targets = new Map();
    const legacy = this.config.connectionId;
    if (isConnectionId(legacy)) {
      if (!connectionListSucceeded || byId.size === 0 || byId.has(legacy)) {
        targets.set(legacy, byId.get(legacy) ?? null);
      } else {
        this.metrics.restoreSkipped += 1;
        this.logger.warn("Skipping orphaned legacy WhatsApp session restore.", {
          connectionId: legacy,
          reason: "connection_record_missing",
        });
      }
    }
    if (this.config.multiSession) {
      for (const row of rows) {
        const id = row.connection_id ?? row.id;
        if (isConnectionId(id) && this.isManaged(id)) targets.set(id, row);
      }
    }
    return { targets, byId, connectionListSucceeded };
  }

  async cleanupOrphanedMedia() {
    // Unreferenced objects may belong to a committed-but-unacknowledged RPC
    // or a delivered message still queued locally. Recovery wins over GC.
    if (this.journal.pending > 0 || !this.journal.healthy) return 0;
    if (
      typeof this.supabase?.listOrphanedMedia !== "function" ||
      typeof this.supabase?.deleteMediaObject !== "function"
    ) {
      return 0;
    }

    try {
      const orphans = await this.supabase.listOrphanedMedia(100);
      if (!Array.isArray(orphans) || orphans.length === 0) return 0;
      let deleted = 0;
      for (const item of orphans) {
        if (typeof item?.storage_path !== "string") continue;
        try {
          if (await this.supabase.deleteMediaObject(item.storage_path)) deleted += 1;
        } catch {
          this.logger.warn("Orphaned WhatsApp media cleanup failed for one object.");
        }
      }
      if (deleted > 0) this.logger.info("Orphaned WhatsApp media objects cleaned.", { deleted });
      return deleted;
    } catch {
      this.logger.warn("Orphaned WhatsApp media cleanup query failed.");
      return 0;
    }
  }

  // Bound disk growth: a successful outbound send keeps a durable local receipt
  // only until its DB row is authoritative. After that the receipt is redundant,
  // so we drop it once it has aged past a short grace window. Sending/ambiguous
  // receipts are never pruned (they still guard against double delivery).
  async gcOutboundReceipts({ graceMs = 5 * 60 * 1000, now = Date.now } = {}) {
    return this.outboundReceipts.prune((record) => {
      if (record.state !== "persisted") return false;
      const created = typeof record.createdAt === "string" ? Date.parse(record.createdAt) : NaN;
      if (!Number.isFinite(created)) return false;
      return created <= now() - graceMs;
    });
  }

  /**
   * Registra a conexão principal (`WHATSAPP_CONNECTION_ID`) como protegida no
   * banco. Com isso nem a RPC de solicitação nem a de purga aceitam a
   * principal, por qualquer caminho. Idempotente e não bloqueia o boot: a
   * recusa local em `purgeConnection` continua valendo de qualquer forma.
   */
  async ensurePrimaryProtected() {
    const primary = this.config.connectionId;
    if (!isConnectionId(primary) || typeof this.supabase?.protectPrimaryConnection !== "function") return false;
    try {
      await this.supabase.protectPrimaryConnection(primary);
      return true;
    } catch {
      this.logger.warn("Could not register the primary WhatsApp connection as purge-protected.");
      return false;
    }
  }

  async init() {
    if (typeof this.supabase?.listDeletingConnectionIds === "function") {
      const pending = await this.supabase.listDeletingConnectionIds();
      for (const item of Array.isArray(pending) ? pending : []) {
        const id = typeof item === "string" ? item : item?.connection_id;
        if (isConnectionId(id)) this.purgeLocked.add(id);
      }
    }
    await this.journal.init();
    // Recover a crash between the durable WhatsApp receipt and WAL staging.
    // Pending tenant-deletion IDs are already locked and cannot be re-enqueued.
    await this.recoverDeliveredOutboundReceipts();
    this.journal.start();
    void this.journal.flush().catch(() => { this.journal.healthy = false; });
    const { targets, byId, connectionListSucceeded } = await this.restoreTargets();
    const primaryId = this.config.connectionId;
    if (isConnectionId(primaryId) && (!connectionListSucceeded || byId.size === 0 || byId.has(primaryId))) {
      await this.ensurePrimaryProtected();
    }
    const staggerMs = Math.max(0, Number(this.config.restoreStaggerMs ?? 50));
    let restoreIndex = 0;
    for (const [connectionId, row] of targets) {
      if (this.isPurgeLocked(connectionId)) {
        this.metrics.restoreSkipped += 1;
        this.logger.info("WhatsApp session restore skipped.", { connectionId, reason: "organization_deletion_pending" });
        continue;
      }
      const session = this.getSession(connectionId);
      const inspection = await session.inspect();
      session.applyInspection(inspection);
      const decision = decideRestore({
        autoConnect: row?.auto_connect !== false,
        hasCredentials: inspection.hasCredentials,
        registered: inspection.registered,
        disabled: inspection.disabled,
        loggedOut: inspection.loggedOut,
        identityRejected: inspection.identityRejected,
        corrupted: inspection.corrupted,
        legacy: connectionId === this.config.connectionId,
      });
      if (!decision.restore) {
        this.metrics.restoreSkipped += 1;
        this.logger.info("WhatsApp session restore skipped.", {
          connectionId,
          reason: decision.reason,
        });
        continue;
      }
      const delayMs = restoreIndex * staggerMs;
      restoreIndex += 1;
      this.logger.info("Restoring WhatsApp session.", { connectionId, reason: decision.reason, delayMs });
      const triggerRestore = () => {
        if (this.stopping || session.stopping || session.disabled) return;
        void session.connect().catch(async () => {
          this.logger.error("WhatsApp session restore failed.", { connectionId });
          await session.setStatus("error");
          session.scheduleReconnect();
        });
      };
      if (delayMs === 0) {
        triggerRestore();
      } else {
        const timer = setTimeout(triggerRestore, delayMs);
        timer.unref?.();
      }
    }
    if (!this.mediaCleanupTimer && typeof this.supabase?.listOrphanedMedia === "function") {
      void this.cleanupOrphanedMedia();
      this.mediaCleanupTimer = setInterval(() => void this.cleanupOrphanedMedia(), 6 * 60 * 60 * 1000);
      this.mediaCleanupTimer.unref?.();
    }
    if (!this.outboundReceiptsTimer) {
      void this.gcOutboundReceipts();
      this.outboundReceiptsTimer = setInterval(() => void this.gcOutboundReceipts(), 15 * 60 * 1000);
      this.outboundReceiptsTimer.unref?.();
    }
    if (!this.sessionWatchdogTimer) {
      const watchdogIntervalMs = Math.max(5_000, Number(this.config.sessionWatchdogIntervalMs ?? 45_000));
      this.sessionWatchdogTimer = setInterval(() => void this.checkSessionHealth(), watchdogIntervalMs);
      this.sessionWatchdogTimer.unref?.();
    }
    return this.listStatus();
  }

  async checkSessionHealth({ now = Date.now } = {}) {
    if (this.stopping) return 0;
    const graceMs = Math.max(1_000, Number(this.config.zombieGraceMs ?? 10_000));
    let recovered = 0;
    for (const session of this.sessions.values()) {
      if (session.stopping || session.disabled || session.connecting || !session.socket) continue;
      const ws = session.socket.ws;
      const readyState = typeof ws?.readyState === "number" ? ws.readyState : null;
      // WebSocket readyState: 0 CONNECTING, 1 OPEN, 2 CLOSING, 3 CLOSED.
      if (readyState !== null && readyState >= 2) {
        if (session.zombieDetectedAt === 0) {
          session.zombieDetectedAt = now();
          continue;
        }
        if (now() - session.zombieDetectedAt >= graceMs) {
          const dead = session.socket;
          session.socket = null;
          session.socketPairingReady = false;
          session.zombieDetectedAt = 0;
          session.disposeSocket(dead, "Watchdog evicted zombie WhatsApp socket");
          this.metrics.zombieSocketsRecovered += 1;
          recovered += 1;
          this.logger.warn({
            connectionId: session.connectionId,
            wsReadyState: readyState,
          }, "Watchdog recovered zombie WhatsApp socket.");
          session.scheduleReconnect();
        }
      } else {
        session.zombieDetectedAt = 0;
      }
    }
    return recovered;
  }

  invalidateConfiguredIdentity(connectionId) {
    // Local registration/reconfiguration hooks can explicitly fence the current generation.
    this.getSession(connectionId).invalidateConfiguredIdentity();
  }

  getConfiguredIdentity(connectionId) {
    const session = this.getSession(connectionId);
    const cached = session.configuredIdentity;
    if (cached?.isCurrent()) return cached;
    if (this.stopping || session.stopping) throw identityUnavailable("identity_scope_changed");
    if (!this.supabase?.getConfiguredPhone) {
      throw new PairingError("supabase_unavailable", "Serviço sem acesso ao Supabase.", 503);
    }
    const generation = session.configuredIdentityGeneration;
    const socket = session.socket;
    const authState = session.authState;
    const entry = {
      expiresAt: null, // Pending RPCs are also shared; the adapter already bounds network timeouts.
      isCurrent: () => this.sessions.get(connectionId) === session
        && session.configuredIdentity === entry && session.configuredIdentityGeneration === generation
        && session.socket === socket && session.authState === authState && !session.stopping && !this.stopping
        && (entry.expiresAt === null || this.identityNow() < entry.expiresAt),
      assertCurrent: () => {
        if (!entry.isCurrent()) throw identityUnavailable("identity_scope_changed");
      },
    };
    session.configuredIdentity = entry;
    // Defer the RPC until the entry is published, so synchronous throws/re-entrant callers
    // cannot create parallel lookups. No stale callback ever installs a cache value.
    entry.promise = Promise.resolve().then(() => {
      entry.assertCurrent();
      return this.supabase.getConfiguredPhone(connectionId);
    }).then((phone) => {
      entry.assertCurrent();
      if (typeof phone !== "string" || !/^\+?[\d\s().-]+$/.test(phone.trim())
        || !/^\d{10,15}$/.test(phone.replace(/\D/g, ""))) throw identityUnavailable("identity_missing");
      entry.expiresAt = this.identityNow() + CONFIGURED_IDENTITY_TTL_MS;
      return phone;
    }).catch((cause) => {
      // A failure/timeout is never positive or stale fallback cache. An old failure must
      // also not clear a NEW generation's pending/verified identity.
      if (session.configuredIdentity === entry) session.configuredIdentity = null;
      throw cause?.code === "identity_unavailable" ? cause : identityUnavailable("identity_lookup_failed", cause);
    });
    return entry;
  }

  getConfiguredPhone(connectionId) {
    return this.getConfiguredIdentity(connectionId).promise;
  }

  async syncContacts(session, contacts) {
    if (
      !Array.isArray(contacts) ||
      contacts.length === 0 ||
      typeof this.supabase?.syncContactNames !== "function"
    ) return 0;

    this.metrics.contactsReceived += contacts.length;
    const lidMapping = session.socket?.signalRepository?.lidMapping;
    const byPhone = new Map();

    for (const contact of contacts) {
      const name = normalizeBaileysContactName(contact);
      if (!name) continue;
      const phone = await resolveBaileysContactPhone(contact, lidMapping);
      if (!phone) continue;

      // Vários identificadores/eventos podem apontar para o mesmo telefone.
      // O último contato válido do lote vence, sem duplicar a chamada ao banco.
      byPhone.set(phone, name);
    }

    const entries = [...byPhone].map(([phone, name]) => ({
      phone_number: phone,
      display_name: name,
    }));
    let updatedTotal = 0;

    for (let offset = 0; offset < entries.length; offset += 100) {
      const batch = entries.slice(offset, offset + 100);
      try {
        const result = await this.supabase.syncContactNames(session.connectionId, batch);
        const updated = Number(result);
        updatedTotal += Number.isSafeInteger(updated) && updated >= 0 ? updated : batch.length;
        this.metrics.contactSyncBatches += 1;
      } catch {
        this.metrics.contactSyncFailed += 1;
        // Não registrar telefone, nome nem payload do contato.
        this.logger.warn("WhatsApp contact name sync failed.", {
          connectionId: session.connectionId,
          contacts: batch.length,
        });
      }
    }

    this.metrics.contactNamesUpdated += updatedTotal;
    // Fotos são enriquecimento opcional e assíncrono. Limita o lote para
    // evitar uma rajada de consultas ao WhatsApp em sincronizações grandes.
    void settleInBatches(
      entries.slice(0, 50),
      (entry) => this.syncCustomerProfile(session, {
        customer_phone: entry.phone_number,
        customer_name: entry.display_name,
      }, true),
      3,
    );
    return updatedTotal;
  }

  async processJournalRecord(payload) {
    if (this.isPurgeLocked(payload?.connectionId)) {
      // Mantém o registro intacto; a purga o remove sob o lock do journal.
      throw Object.assign(new Error("connection_deleting"), { code: "connection_deleting" });
    }
    if (payload.deliveryStatus) {
      const { external_message_id: externalMessageId, status, chat_jid: chatJid } = payload.deliveryStatus;
      const updated = await this.supabase.updateMessageStatus(
        payload.connectionId,
        externalMessageId,
        status,
        chatJid,
      );
      if (!updated) {
        throw Object.assign(new Error("delivery_status_message_not_persisted_yet"), {
          code: "delivery_status_message_not_persisted_yet",
        });
      }
      this.metrics.deliveryStatusUpdates += 1;
      return { statusUpdated: true };
    }
    const session = this.getSession(payload.connectionId);
    let event = payload.event;
    let identity;
    if (payload.raw) {
      // Socket-open verification is asynchronous; ingestion may arrive first.
      // Bind replay to the authenticated owner observed when the batch arrived,
      // never to a different socket/account that happens to exist on retry.
      const ownerJids = payload.ownerJids;
      if (!Array.isArray(ownerJids) || !ownerJids.some((jid) => typeof jid === "string"
        && /^\d+(?::\d+)?@(s\.whatsapp\.net|c\.us)$/i.test(jid.trim()))) {
        throw Object.assign(new Error("ingestion_origin_unverified"), { code: "ingestion_origin_unverified" });
      }
      identity = this.getConfiguredIdentity(payload.connectionId);
      const configuredPhone = await identity.promise;
      identity.assertCurrent();
      const decision = buildIdentityDecision({ jids: ownerJids, configuredPhone });
      if (!decision.verified) {
        throw Object.assign(new Error("ingestion_origin_unverified"), { code: "ingestion_origin_unverified", reason: decision.reason });
      }
      let candidate = payload.raw;
      const key = candidate.key;
      if (key.remoteJid?.endsWith("@lid") && !key.remoteJidAlt?.endsWith("@s.whatsapp.net")) {
        const pn = await session.socket?.signalRepository?.lidMapping?.getPNForLID?.(key.remoteJid);
        candidate = { ...candidate, key: { ...key, remoteJidAlt: pn } };
      }
      event = normalizeBaileysMessage(candidate);
      if (!event) {
        const mutation = extractBaileysMessageMutation(candidate);
        if (mutation) {
          identity?.assertCurrent();
          if (typeof this.supabase?.applyMessageMutation === "function") {
            await this.supabase.applyMessageMutation(payload.connectionId, mutation);
            this.metrics.messageMutationsApplied += 1;
          }
          return { mutated: true, mutationType: mutation.mutation_type };
        }
        throw Object.assign(new Error("identity_mapping_pending"), { code: "identity_mapping_pending" });
      }
      event.source = payload.source;
      payload.event = event; // Safe diagnostic shape; values never logged.
      if (event.chat_type === "group" && typeof session.socket?.groupMetadata === "function") {
        let name = session.groupMetadataCache.get(event.chat_jid);
        if (!name) {
          try {
            const metadata = await promiseWithTimeout(session.socket.groupMetadata(event.chat_jid), 5000);
            name = normalizeBaileysContactName({ name: metadata?.subject });
            if (name) {
              session.groupMetadataCache.set(event.chat_jid, name);
              if (session.groupMetadataCache.size > 500) session.groupMetadataCache.delete(session.groupMetadataCache.keys().next().value);
            }
          } catch { /* Optional enrichment cannot block persistence. */ }
        }
        if (name) event.chat_name = name;
      }
    }
    // A replacement/reconfiguration during async PN/group enrichment invalidates this
    // attempt too. Retry keeps using the journal's ORIGINAL ownerJids, never socket.user.
    identity?.assertCurrent();
    const result = await this.supabase.ingest(payload.connectionId, event);
    if (event.direction === "outbound" && typeof this.supabase.updateMessageStatus === "function") {
      const statusSaved = await this.supabase.updateMessageStatus(
        payload.connectionId,
        event.external_message_id,
        "sent",
        event.chat_jid,
      );
      if (!statusSaved) {
        throw Object.assign(new Error("outbound_sent_status_not_persisted"), {
          code: "outbound_sent_status_not_persisted",
        });
      }
    }
    const media = payload.media ?? (payload.raw && ["image", "audio", "video", "document"].includes(event.message_type) ? {
      message: payload.raw,
      metadata: { mimeType: event.media_mime_type, filename: event.media_filename,
        sizeBytes: event.media_size_bytes, isGif: event.media_is_gif === true, chatJid: event.chat_jid },
    } : null);
    if (media && typeof this.supabase.uploadMedia === "function") {
      if (media.buffer) await this.supabase.uploadMedia(payload.connectionId, event.external_message_id, media.buffer, media.metadata);
      else await this.downloadAndStoreMedia({ session, event, ...media });
    }
    if (event.is_forwarded === true && this.supabase.markMessageForwarded) {
      await this.supabase.markMessageForwarded(payload.connectionId, event.chat_jid, event.external_message_id, payload.completion?.forwardedFromMessageId ?? null);
    }
    if (payload.completion?.textRequestId && this.supabase.completeOutboundTextRequest) {
      await this.supabase.completeOutboundTextRequest(payload.connectionId, payload.completion.textRequestId, event.external_message_id);
    }
    if (payload.completion?.mediaRequestId) {
      await this.supabase.completeOutboundMediaRequest(payload.connectionId, payload.completion.mediaRequestId, event.external_message_id, true);
    }
    const receiptId = payload.completion?.outboundReceiptId;
    if (typeof receiptId === "string" && /^[a-f0-9]{64}$/.test(receiptId)) {
      // Do not await the receipt lock while the ingestion-journal lock is
      // held. A duplicate request can own the receipt lock while waiting for
      // this journal record, so awaiting here would invert lock order.
      void this.outboundReceipts.locked(receiptId, async () => {
        const receipt = await this.outboundReceipts.read(receiptId);
        if (receipt?.event?.external_message_id === event.external_message_id && receipt.state !== "persisted") {
          await this.outboundReceipts.write(receiptId, { ...receipt, state: "persisted" });
        }
      }).catch(() => {
        this.logger.warn("Outbound receipt state reconciliation deferred.", {
          connectionId: payload.connectionId,
        });
      });
    }
    if (event.direction === "inbound") void this.syncCustomerProfile(session, event);
    if (event.direction === "outbound" && event.message_type === "text" && typeof event.content === "string") {
      void this.reconcileUnknownOutboundReceipt(payload.connectionId, event).catch(() => {});
    }
    return result;
  }

  registerUnknownOutboundReceipt(receiptId, receipt) {
    if (!receipt?.connectionId || !receipt?.targetJid || !receipt?.contentSha256) return;
    const key = `${receipt.connectionId}:${receipt.targetJid}:${receipt.contentSha256}`;
    const list = this.unknownReceiptIndex.get(key) ?? [];
    if (!list.includes(receiptId)) list.push(receiptId);
    this.unknownReceiptIndex.set(key, list);
    while (this.unknownReceiptIndex.size > 500) {
      const oldest = this.unknownReceiptIndex.keys().next().value;
      if (oldest === undefined) break;
      this.unknownReceiptIndex.delete(oldest);
    }
  }

  async reconcileUnknownOutboundReceipt(connectionId, event) {
    const contentSha256 = createHash("sha256").update(event.content.trim(), "utf8").digest("hex");
    const key = `${connectionId}:${event.chat_jid}:${contentSha256}`;
    const candidates = this.unknownReceiptIndex.get(key);
    if (!candidates || candidates.length === 0) return false;
    await this.outboundReceipts.init();
    const cutoffMs = Date.now() - 15 * 60 * 1000;
    while (candidates.length > 0) {
      const receiptId = candidates.shift();
      let reconciled = false;
      await this.outboundReceipts.locked(receiptId, async () => {
        const receipt = await this.outboundReceipts.read(receiptId, { silent: true });
        if (!receipt || receipt.state !== "unknown" || receipt.event) return;
        const createdMs = Date.parse(receipt.createdAt ?? "");
        if (Number.isFinite(createdMs) && createdMs < cutoffMs) return;
        await this.outboundReceipts.write(receiptId, {
          ...receipt,
          state: "delivered",
          event,
          completion: {
            ...(receipt.completion ?? {}),
            textRequestId: receipt.requestId,
          },
          reconciledViaEcho: true,
          updatedAt: new Date().toISOString(),
        });
        reconciled = true;
      });
      if (reconciled) {
        if (candidates.length === 0) this.unknownReceiptIndex.delete(key);
        this.metrics.outboundEchoReconciled += 1;
        return true;
      }
    }
    this.unknownReceiptIndex.delete(key);
    return false;
  }

  async handleMessageUpdates(session, entries) {
    if (session.stopping || this.isPurgeLocked(session.connectionId)) return;
    const normalizedEntries = entries
      .map((entry) => normalizeBaileysMessageStatusUpdate(entry))
      .filter(Boolean);
    if (normalizedEntries.length === 0) return;
    const staged = [];
    for (const item of normalizedEntries) {
      if (item.status) {
        const id = journalId(session.connectionId, "delivery-status", `${item.external_message_id}:${item.status}`);
        await this.journal.stage(id, {
          connectionId: session.connectionId,
          deliveryStatus: {
            external_message_id: item.external_message_id,
            status: item.status,
            chat_jid: item.chat_jid ?? null,
          },
        });
        staged.push(id);
      }
      if (item.mutation && typeof this.supabase?.applyMessageMutation === "function") {
        const applied = await this.supabase.applyMessageMutation(session.connectionId, item.mutation);
        if (applied) this.metrics.messageMutationsApplied += 1;
      }
    }
    if (staged.length > 0) {
      this.journal.start();
      await settleInBatches(staged, (id) => this.journal.attempt(id), 5);
    }
  }

  async stageOutboundReceipt(session, receiptId, receipt, { attemptNow = true } = {}) {
    const event = receipt?.event;
    if (!event || typeof event.external_message_id !== "string" || typeof event.chat_jid !== "string") {
      throw new Error("outbound_receipt_event_missing");
    }
    const journalRecordId = journalId(session.connectionId, event.chat_jid, event.external_message_id);
    const completion = { ...(receipt.completion ?? {}), outboundReceiptId: receiptId };
    this.journal.start();
    await this.journal.stage(journalRecordId, {
      connectionId: session.connectionId,
      event: { ...event, source: "live" },
      media: null,
      origin: "outbound",
      completion,
    });
    if (attemptNow) {
      // The encrypted/fsynced WAL is authoritative. A failed RPC remains in
      // the journal and is retried by its regular recovery worker.
      void this.journal.attempt(journalRecordId).catch((error) => {
        this.logger.warn({
          ...persistenceDiagnostic(session.connectionId, { ...event, source: "live" }, error, "outbound"),
          durable: true,
        }, "Outbound message is queued for database persistence.");
      });
    }
    return journalRecordId;
  }

  async recoverDeliveredOutboundReceipts() {
    await this.outboundReceipts.init();
    const files = (await readdir(this.outboundReceipts.directory)).filter((name) => /^[a-f0-9]{64}\.wal$/.test(name));
    let recovered = 0;
    for (const file of files) {
      const receiptId = file.slice(0, -4);
      let receipt;
      try { receipt = await this.outboundReceipts.read(receiptId, { silent: true }); } catch { continue; }
      if (receipt?.state === "unknown" && isConnectionId(receipt.connectionId)) {
        this.registerUnknownOutboundReceipt(receiptId, receipt);
        continue;
      }
      // Old receipts without a connection ID are kept intact for the normal
      // requestId retry path; never infer their source connection.
      if (receipt?.state !== "delivered" || !isConnectionId(receipt.connectionId) || !receipt.event) continue;
      try {
        const session = this.getSession(receipt.connectionId);
        await this.stageOutboundReceipt(session, receiptId, receipt, { attemptNow: false });
        recovered += 1;
      } catch {
        this.logger.warn("A delivered outbound receipt was retained for later recovery.", {
          connectionId: receipt.connectionId,
        });
      }
    }
    return recovered;
  }

  async persistEvent(session, event, source, media = null, origin = source, completion = null) {
    this.journal.start();
    return this.journal.submit(journalId(session.connectionId, event.chat_jid, event.external_message_id), {
      connectionId: session.connectionId, event: { ...event, source }, media, origin, completion,
    });
  }

  async ingest(session, messages, source) {
    if (!this.supabase?.ingest || !Array.isArray(messages) || messages.length === 0) return;
    if (session.stopping || this.isPurgeLocked(session.connectionId)) {
      this.metrics.ingestionSkipped += messages.length;
      return;
    }
    const staged = [];
    const owner = session.socket?.user ?? session.authState?.creds?.me;
    const ownerJids = [owner?.id, owner?.lid].filter(Boolean);
    // Journal the ENTIRE batch before any RPC, LID lookup or media download.
    // Raw payloads are encrypted; replay can resolve PN mappings learned later.
    for (const message of messages) {
      const key = message?.key;
      if (isIgnorableProtocolMessage(message)) {
        this.metrics.protocolControlIgnored += 1;
        continue;
      }
      if (!isRecoverableMessage(message) || [key?.remoteJid, key?.remoteJidAlt].includes("status@broadcast")
        || ![key?.remoteJid, key?.remoteJidAlt].some((jid) => typeof jid === "string" && /@(s\.whatsapp\.net|c\.us|lid|g\.us|broadcast)$/.test(jid))) {
        this.metrics.ingestionSkipped += 1;
        continue;
      }
      const id = journalId(session.connectionId, key.remoteJid, key.id);
      try {
        await this.journal.stage(id, { connectionId: session.connectionId, raw: message,
          event: normalizeBaileysMessage(message), source, origin: source,
          ownerJids });
        staged.push(id);
      } catch {
        this.journal.healthy = false;
        this.metrics.ingestionFailed += 1;
        this.logger.error({ connectionId: session.connectionId, code: "journal_write_failed" }, "Message could not be durably queued.");
      }
    }
    this.journal.start();
    const outcomes = await settleInBatches(staged, (id) => this.journal.attempt(id), 5);
    this.metrics.ingestionSucceeded += outcomes.filter((outcome) => outcome.status === "fulfilled").length;
    this.metrics.ingestionFailed += outcomes.filter((outcome) => outcome.status === "rejected").length;
    session.lastIngestionAt = new Date().toISOString();
    this.metrics.lastIngestionAt = session.lastIngestionAt;
  }

  rememberCustomerProfile(cacheKey, expiresAt) {
    this.customerProfileCache.delete(cacheKey);
    this.customerProfileCache.set(cacheKey, expiresAt);
    while (this.customerProfileCache.size > 1_000) {
      const oldestKey = this.customerProfileCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.customerProfileCache.delete(oldestKey);
    }
  }

  async syncCustomerProfile(session, event, force = false) {
    if (typeof this.supabase?.syncCustomerProfile !== "function") return;
    const socket = session.socket;
    if (!socket) return;

    const phoneDigits = String(event.customer_phone ?? "").replace(/\D/g, "");
    if (!/^[1-9]\d{7,14}$/.test(phoneDigits)) return;
    const cacheKey = `${session.connectionId}:${phoneDigits}`;
    const cachedUntil = this.customerProfileCache.get(cacheKey) ?? 0;
    if (!force && cachedUntil > Date.now()) {
      this.rememberCustomerProfile(cacheKey, cachedUntil);
      return;
    }
    this.rememberCustomerProfile(cacheKey, Date.now() + 6 * 60 * 60 * 1000);

    try {
      const jid = `${phoneDigits}@s.whatsapp.net`;
      let avatarUrl = null;
      if (typeof socket.profilePictureUrl === "function") {
        try {
          const pictureUrl = await promiseWithTimeout(socket.profilePictureUrl(jid, "image"), 8_000);
          if (typeof pictureUrl === "string" && pictureUrl) {
            const parsed = new URL(pictureUrl);
            if (
              parsed.protocol === "https:" &&
              (parsed.hostname === "whatsapp.net" || parsed.hostname.endsWith(".whatsapp.net"))
            ) {
              avatarUrl = parsed.toString();
            }
          }
        } catch {
          // Foto privada/ausente ou falha de rede não impede atualizar o nome.
        }
      }
      if (socket !== session.socket) {
        // A sessão foi substituída durante o lookup. Não mantenha cache longo
        // para uma resposta pertencente ao socket antigo.
        this.customerProfileCache.delete(cacheKey);
        return;
      }
      const synced = await this.supabase.syncCustomerProfile(session.connectionId, {
        phone: event.customer_phone,
        name: event.customer_name,
        avatarUrl,
      });
      this.rememberCustomerProfile(
        cacheKey,
        Date.now() + (synced === false ? 5 * 60 * 1000 : 6 * 60 * 60 * 1000),
      );
    } catch {
      this.rememberCustomerProfile(cacheKey, Date.now() + 5 * 60 * 1000);
      this.logger.debug?.("WhatsApp customer profile enrichment skipped.", {
        connectionId: session.connectionId,
      });
    }
  }

  enqueueMediaDownload(session, event, message, metadata) {
    if (typeof this.supabase?.uploadMedia !== "function" || typeof this.downloadMedia !== "function") {
      return;
    }
    if (this.isPurgeLocked(session.connectionId)) return;
    if (this.mediaQueue.length >= MAX_QUEUED_MEDIA) {
      this.metrics.mediaDownloadSkipped += 1;
      void this.supabase.setMediaStatus?.(
        session.connectionId,
        event.external_message_id,
        "skipped",
        metadata,
      ).catch?.(() => {});
      return;
    }
    this.mediaQueue.push({ session, event, message, metadata });
    this.metrics.mediaQueued += 1;
    this.pumpMediaQueue();
  }

  pumpMediaQueue() {
    while (this.activeMediaDownloads < MEDIA_DOWNLOAD_CONCURRENCY && this.mediaQueue.length > 0) {
      const item = this.mediaQueue.shift();
      const connectionId = item.session.connectionId;
      if (this.isPurgeLocked(connectionId)) continue;
      this.activeMediaDownloads += 1;
      this.activeMediaByConnection.set(connectionId, (this.activeMediaByConnection.get(connectionId) ?? 0) + 1);
      void this.downloadAndStoreMedia(item).catch(() => {}).finally(() => {
        this.activeMediaDownloads -= 1;
        const remaining = (this.activeMediaByConnection.get(connectionId) ?? 1) - 1;
        if (remaining > 0) this.activeMediaByConnection.set(connectionId, remaining);
        else this.activeMediaByConnection.delete(connectionId);
        this.pumpMediaQueue();
      });
    }
  }

  async downloadAndStoreMedia({ session, event, message, metadata }) {
    const markStatus = async (status) => {
      if (typeof this.supabase?.setMediaStatus !== "function") return;
      try {
        await this.supabase.setMediaStatus(session.connectionId, event.external_message_id, status, metadata);
      } catch {
        this.logger.warn("Could not update WhatsApp media download status.", {
          connectionId: session.connectionId,
          status,
        });
      }
    };

    if (Number.isFinite(metadata.sizeBytes) && metadata.sizeBytes > MAX_MEDIA_BYTES) {
      this.metrics.mediaDownloadSkipped += 1;
      await markStatus("skipped");
      return;
    }

    const mimeType = String(metadata.mimeType ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_MEDIA_TYPES[mimeType]) {
      this.metrics.mediaDownloadSkipped += 1;
      await markStatus("skipped");
      const unsupported = Object.assign(new Error("unsupported_media_type"), {
        code: "unsupported_media_type",
        reason: "unsupported_media_type",
      });
      this.logger.warn(
        persistenceDiagnostic(session.connectionId, event, unsupported, event.source ?? "history"),
        "WhatsApp media skipped: unsupported MIME type.",
      );
      return;
    }

    let mediaStage = "download";
    try {
      const stream = await this.downloadMedia(
        message,
        "stream",
        {},
        {
          logger: PRIVATE_LIBRARY_LOGGER,
          reuploadRequest: session.socket?.updateMediaMessage,
        },
      );
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of stream) {
        const part = Buffer.from(chunk);
        totalBytes += part.length;
        if (totalBytes > MAX_MEDIA_BYTES) {
          const error = new Error("media_too_large");
          error.code = "media_too_large";
          throw error;
        }
        chunks.push(part);
      }
      if (totalBytes === 0) throw new Error("empty_media_stream");
      mediaStage = "upload";
      await this.supabase.uploadMedia(
        session.connectionId,
        event.external_message_id,
        Buffer.concat(chunks, totalBytes),
        { ...metadata, mimeType: metadata.mimeType || "application/octet-stream" },
      );
      this.metrics.mediaDownloaded += 1;
    } catch (error) {
      const tooLarge = error?.code === "media_too_large";
      const permanentStorageRejection = mediaStage === "upload"
        && error?.code === "media_upload_failed"
        && [400, 413, 415, 422].includes(error?.status);
      const mediaDiagnostic = mediaFailureDiagnostic(error, mediaStage, message);
      // downloadMedia already receives Baileys' updateMediaMessage callback.
      // The device's explicit NOT_FOUND/DECRYPTION_ERROR response is terminal,
      // and a missing mediaKey cannot be re-uploaded by Baileys. A history CDN
      // 404 after the reupload attempt is terminal too: retrying the same
      // expired media key cannot recover bytes and only pins the WAL forever.
      // Keep generic HTTP/network failures retryable in the encrypted WAL.
      const explicitDeviceRejection = [
        "NOT_FOUND",
        "DECRYPTION_ERROR",
      ].includes(mediaDiagnostic.mediaRetryResult);
      const historyMediaUnavailable = mediaStage === "download"
        && event.source === "history"
        && mediaDiagnostic.mediaHttpStatus === 404;
      const permanentWhatsAppRejection = mediaStage === "download" && (
        explicitDeviceRejection
        || (mediaDiagnostic.mediaKeyKind === "missing" && !historyMediaUnavailable)
      );
      const skipped = tooLarge || permanentStorageRejection || permanentWhatsAppRejection;
      const terminal = skipped || historyMediaUnavailable;
      if (skipped) this.metrics.mediaDownloadSkipped += 1;
      else this.metrics.mediaDownloadFailed += 1;
      await markStatus(skipped ? "skipped" : "failed");

      const durableError = !terminal && mediaStage === "download"
        ? Object.assign(new Error("media_download_failed"), {
            code: "media_download_failed",
            reason: "media_download_failed",
            cause: error,
          })
        : error;
      const diagnostic = {
        ...persistenceDiagnostic(session.connectionId, event, durableError, event.source ?? "history"),
        ...mediaDiagnostic,
      };
      const logKey = [
        "media",
        diagnostic.connection,
        diagnostic.origin,
        diagnostic.messageType,
        diagnostic.reason,
        diagnostic.mediaStage,
        diagnostic.mediaHttpStatus ?? "none",
        diagnostic.mediaRetryResult ?? "none",
        diagnostic.mediaKeyKind ?? "unknown",
      ].join(":");
      const logRate = this.diagnosticLogRateLimit(logKey);
      if (logRate.allowed) {
        this.logger.warn({
          ...diagnostic,
          suppressedSinceLastLog: logRate.suppressed,
        }, historyMediaUnavailable
          ? "WhatsApp media is unavailable after the history reupload attempt; retry stopped."
          : skipped
            ? "WhatsApp media skipped: unsupported or permanently rejected."
            : "WhatsApp media download failed.");
      }

      // Download failures are per-message; retain this encrypted WAL item and
      // allow unrelated text/history records to continue through the journal.
      // Permanent allowlisted Storage rejections are terminal for this media.
      // Transient Storage/network failures preserve their status and trip the
      // journal's circuit breaker while the event remains encrypted and durable.
      if (!terminal) throw durableError;
    }
  }

  async requestPairing(connectionId, phone, options) {
    return this.getSession(connectionId).requestPairing(phone, options);
  }

  async deleteUnpairedRegistration(connectionId, expectedPhone) {
    if (connectionId === this.config.connectionId) {
      throw new PairingError("primary_connection_protected", "A conexão principal é protegida e não pode ser excluída.", 409);
    }
    if (typeof expectedPhone !== "string" || !expectedPhone.trim()) {
      throw new PairingError("invalid_phone_confirmation", "Confirme o telefone exato antes de excluir.", 400);
    }
    const session = this.getSession(connectionId);
    if (session.stopping || session.connecting || session.connectPromise || session.authResetInProgress || session.socket || session.authState || session.registered || session.pairingInFlight.size > 0) {
      throw new PairingError("connection_session_busy", "A conexão está em uso ou iniciando. A exclusão foi bloqueada.", 409);
    }
    // Fecha a janela para um novo pareamento enquanto o estado é verificado e a RPC executa.
    session.stopping = true;
    session.invalidateConfiguredIdentity();
    try {
      let hasCredentials = false;
      try {
        await session.fsOps.stat(session.authFile("creds.json"));
        hasCredentials = true;
      } catch (error) {
        if (error?.code !== "ENOENT") {
          throw new PairingError("session_state_unavailable", "Não foi possível verificar com segurança as credenciais desta conexão.", 503);
        }
      }
      if (hasCredentials || session.registered || session.socket || session.authState || session.pairingInFlight.size > 0) {
        throw new PairingError("connection_session_present", "Há credenciais ou estado de sessão associado a este número. A exclusão foi bloqueada.", 409);
      }
      if (!this.supabase?.deleteUnpairedConnection) {
        throw new PairingError("supabase_unavailable", "Não foi possível confirmar a exclusão no banco de dados.", 503);
      }
      const result = await this.supabase.deleteUnpairedConnection(connectionId, expectedPhone.trim());
      this.sessions.delete(connectionId);
      return result;
    } catch (error) {
      session.stopping = false;
      const messages = {
        connection_has_conversations: "Este número já possui conversas. O cadastro não pode ser excluído para preservar o histórico.",
        connection_active: "Esta conexão está ativa e não pode ser excluída.",
        phone_confirmation_mismatch: "O telefone digitado não corresponde ao cadastro.",
        connection_not_found: "Conexão não encontrada.",
      };
      if (messages[error?.code]) {
        const status = error.code === "phone_confirmation_mismatch" ? 400 : error.code === "connection_not_found" ? 404 : 409;
        throw new PairingError(error.code, messages[error.code], status);
      }
      throw error;
    }
  }

  /**
   * Exclusão definitiva coordenada de UMA conexão adicional.
   *
   * Só age sobre conexões que um administrador marcou no banco
   * (`request_whatsapp_connection_purge`). Ordem: validação → trava local →
   * parar/invalidar a sessão → drenar mídia → journals/receipts → credenciais
   * → Storage (prefixo exato) → banco (RPC atômica, recusa se ainda houver
   * objeto no Storage) → verificação de todas as camadas → memória.
   *
   * O registro da conexão no banco é apagado POR ÚLTIMO: enquanto qualquer
   * camada falhar, a conexão continua visível, bloqueada e a operação pode
   * ser repetida com segurança (cada passo é idempotente).
   */
  async purgeConnection(connectionId, expectedPhone, { organizationDeletion = false } = {}) {
    if (!isConnectionId(connectionId)) {
      throw new PairingError("invalid_connection_id", "Identificador de conexão inválido.", 400);
    }
    if (!organizationDeletion && (!this.config.connectionId || connectionId === this.config.connectionId)) {
      throw new PairingError("primary_connection_protected", "A conexão principal é protegida e não pode ser excluída.", 409);
    }
    const phone = typeof expectedPhone === "string" ? expectedPhone.trim() : "";
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new PairingError("invalid_phone_confirmation", "Confirme o telefone exato antes de excluir.", 400);
    }
    const inFlight = this.purgeRuns.get(connectionId);
    if (inFlight) {
      // A própria execução já marcou a conexão como purgeLocked; por isso o
      // retry compatível precisa ser reconhecido antes de assertManageable().
      // O telefone continua vinculado à execução que já foi validada no banco.
      if (inFlight.phone !== phone) {
        throw new PairingError("phone_confirmation_mismatch", "O telefone digitado não corresponde ao cadastro.", 400);
      }
      return await inFlight.promise;
    }
    this.assertManageable(connectionId);
    const supabase = this.supabase;
    if (
      typeof supabase?.getConnectionPurgeState !== "function" ||
      typeof supabase?.listConnectionMediaObjects !== "function" ||
      typeof supabase?.deleteConnectionMediaObjects !== "function" ||
      typeof supabase?.purgeConnectionData !== "function"
    ) {
      throw new PairingError("supabase_unavailable", "Não foi possível confirmar a exclusão no banco de dados.", 503);
    }
    const run = this.runPurge(connectionId, phone, { organizationDeletion });
    const entry = { phone, promise: run };
    this.purgeRuns.set(connectionId, entry);
    try {
      return await run;
    } finally {
      if (this.purgeRuns.get(connectionId) === entry) this.purgeRuns.delete(connectionId);
    }
  }

  /**
   * Exclusão de todas as conexões pertencentes a uma organização já marcada
   * pelo backend. Só esta operação interna pode incluir a conexão principal.
   * A rota HTTP é protegida pelo token de serviço e recebe IDs/telefones
   * obtidos exclusivamente da RPC administrativa no servidor web.
   */
  async purgeOrganizationConnections(organizationId, connections) {
    if (!isConnectionId(organizationId) || !Array.isArray(connections) || connections.length > 500) {
      throw new PairingError("invalid_organization_purge", "Solicitação de exclusão de organização inválida.", 400);
    }
    const seen = new Set();
    const normalized = connections.map((item) => {
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      const phone = typeof item?.phone_number === "string" ? item.phone_number.trim() : "";
      if (!isConnectionId(id) || !/^[+][1-9][0-9]{7,14}$/.test(phone) || seen.has(id)) {
        throw new PairingError("invalid_organization_purge", "A lista de conexões da organização é inválida.", 400);
      }
      seen.add(id);
      return { id, phone_number: phone };
    });
    // A principal fica por último: seu diretório legado é a raiz do volume,
    // que também contém os journals compartilhados e diretórios secundários.
    normalized.sort((a, b) => Number(a.id === this.config.connectionId) - Number(b.id === this.config.connectionId));

    // Bloqueia novas operações e interrompe TODAS as sessões antes de apagar
    // qualquer conexão. Assim não existe janela em que um número ainda ativo
    // possa enviar/receber mensagens enquanto outro já está sendo removido.
    for (const connection of normalized) this.purgeLocked.add(connection.id);
    for (const connection of normalized) {
      try {
        await this.stopSessionForPurge(connection.id);
      } catch (error) {
        return {
          ok: false,
          complete: false,
          failedConnectionId: connection.id,
          code: error?.code ?? "purge_session_stop_failed",
          error: "Não foi possível encerrar todas as sessões WhatsApp. Nenhum cadastro relacional foi removido; retome a operação.",
        };
      }
    }

    const results = [];
    for (const connection of normalized) {
      try {
        const result = await this.purgeConnection(connection.id, connection.phone_number, { organizationDeletion: true });
        if (result?.complete !== true) {
          return { ok: false, complete: false, failedConnectionId: connection.id, results };
        }
        results.push({ connectionId: connection.id, complete: true });
      } catch (error) {
        return {
          ok: false,
          complete: false,
          failedConnectionId: connection.id,
          code: error?.code ?? "organization_connection_purge_failed",
          error: error?.message ?? "Falha ao excluir uma conexão da organização.",
          details: error?.details ?? null,
          results,
        };
      }
    }
    return { ok: true, complete: true, organizationId, purgedConnections: results.length, results };
  }

  async runPurge(connectionId, phone, { organizationDeletion = false } = {}) {
    const layers = {};
    const fail = (layer, code, message, status = 500, extra = {}) => {
      layers[layer] = { ...(layers[layer] ?? {}), status: "failed", code };
      const error = new PairingError(code, message, status);
      error.details = {
        complete: false,
        retryable: true,
        failedLayer: layer,
        connectionId,
        layers,
        ...extra,
      };
      return error;
    };

    // 0. Reafirma a proteção da principal no banco (idempotente). Fica aqui,
    //    depois de `purgeRuns.set`, para não abrir janela de concorrência.
    if (!organizationDeletion) await this.ensurePrimaryProtected();

    // 1. Validação (nenhuma alteração ainda).
    let state;
    try {
      state = await this.supabase.getConnectionPurgeState(connectionId);
    } catch {
      throw new PairingError("purge_state_unavailable", "Não foi possível verificar a conexão no banco de dados. Nada foi apagado.", 503);
    }
    const report = state?.report ?? {};
    const blockers = Array.isArray(report.blockers) ? report.blockers : [];
    if (state?.purge_protected === true && !organizationDeletion) {
      // Registrada como principal no banco: nunca trava, para ou apaga fora
      // do fluxo de exclusão integral da própria organização.
      throw new PairingError("primary_connection_protected", "A conexão principal é protegida e não pode ser excluída.", 409);
    }
    if (!state?.exists && !state?.purge_recorded) {
      throw new PairingError("connection_not_found", "Conexão não encontrada.", 404);
    }
    if (state.exists) {
      if (!state.deletion_requested) {
        throw new PairingError("purge_not_requested", "A exclusão definitiva não foi solicitada por um administrador para esta conexão.", 409);
      }
      if (state.phone_number !== phone) {
        throw new PairingError("phone_confirmation_mismatch", "O telefone digitado não corresponde ao cadastro.", 400);
      }
      const blockingCodes = organizationDeletion
        ? blockers.filter((code) => code === "cross_tenant_conversations")
        : blockers;
      if (blockingCodes.length > 0) {
        const error = new PairingError("purge_blocked", "Há registros que não podem ser atribuídos com segurança a esta conexão. A exclusão foi bloqueada.", 409);
        error.details = { blockers: blockingCodes, report };
        throw error;
      }
    }
    layers.validation = { status: "ok", alreadyDeletedInDatabase: !state.exists };

    // 2. Trava local: a partir daqui nenhuma sessão, ingestão ou envio novo.
    this.purgeLocked.add(connectionId);
    this.purgedConnections.delete(connectionId);

    // 3. Parar e invalidar a sessão Baileys.
    try {
      layers.session = await this.stopSessionForPurge(connectionId);
    } catch {
      throw fail("session", "purge_session_stop_failed", "Não foi possível encerrar a sessão do WhatsApp. Nada foi apagado do Storage ou do banco.", 500);
    }

    // 4. Drenar operações pendentes de mídia desta conexão.
    const queuedBefore = this.mediaQueue.length;
    this.mediaQueue = this.mediaQueue.filter((item) => item.session?.connectionId !== connectionId);
    const removedQueued = queuedBefore - this.mediaQueue.length;
    const deadline = Date.now() + (this.config.purgeDrainTimeoutMs ?? 30_000);
    while ((this.activeMediaByConnection.get(connectionId) ?? 0) > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const stillActive = this.activeMediaByConnection.get(connectionId) ?? 0;
    layers.pendingOperations = { status: stillActive === 0 ? "ok" : "failed", mediaQueueRemoved: removedQueued, activeMediaDownloads: stillActive };
    if (stillActive > 0) {
      throw fail("pendingOperations", "purge_media_drain_timeout", "Downloads de mídia desta conexão ainda estão em andamento. Tente novamente em instantes.", 503);
    }

    // 5. Journals (WAL de ingestão) e receipts de envio pertencentes à conexão.
    const owns = (record) => record?.payload?.connectionId === connectionId || record?.connectionId === connectionId;
    try {
      const removed = await this.journal.prune(owns);
      const temporary = await this.journal.pruneTemporary(owns);
      const remaining = await this.journal.countMatching(owns);
      layers.ingestionJournal = {
        status: remaining.matching === 0 ? "ok" : "failed",
        removed,
        temporaryRemoved: temporary.removed,
        remaining: remaining.matching,
        unattributedFiles: temporary.unattributed + remaining.unreadable,
      };
      if (remaining.matching > 0 || (organizationDeletion && (remaining.unreadable > 0 || temporary.unattributed > 0))) {
        throw new Error("journal_records_remaining_or_unattributed");
      }
    } catch {
      throw fail("ingestionJournal", "purge_journal_failed", "Não foi possível remover o journal de ingestão desta conexão.", 500);
    }
    try {
      const removed = await this.outboundReceipts.prune(owns);
      const temporary = await this.outboundReceipts.pruneTemporary(owns);
      const remaining = await this.outboundReceipts.countMatching(owns);
      layers.outboundReceipts = {
        status: remaining.matching === 0 ? "ok" : "failed",
        removed,
        temporaryRemoved: temporary.removed,
        remaining: remaining.matching,
        unattributedFiles: temporary.unattributed + remaining.unreadable,
      };
      if (remaining.matching > 0 || (organizationDeletion && (remaining.unreadable > 0 || temporary.unattributed > 0))) {
        throw new Error("receipts_remaining_or_unattributed");
      }
    } catch {
      throw fail("outboundReceipts", "purge_receipts_failed", "Não foi possível remover os receipts de envio desta conexão.", 500);
    }

    // 6. Credenciais e diretório da sessão (canônico e legado).
    try {
      let removedPaths = 0;
      let remaining = [];
      if (organizationDeletion && connectionId === this.config.connectionId) {
        const preserved = new Set([".ingestion", ".outbound", "connections", ".connections"]);
        const entries = await this.fsOps.readdir(this.config.authDir);
        for (const entry of entries) {
          if (preserved.has(entry)) continue;
          const target = join(this.config.authDir, entry);
          const existed = await this.pathExists(target);
          await this.fsOps.rm(target, { recursive: true, force: true });
          if (existed) removedPaths += 1;
        }
        remaining = (await this.fsOps.readdir(this.config.authDir)).filter((entry) => !preserved.has(entry));
      } else {
        const candidates = connectionAuthDirCandidates(this.config.authDir, connectionId, this.config.connectionId ?? null);
        for (const dir of candidates) {
          const existed = await this.pathExists(dir);
          await this.fsOps.rm(dir, { recursive: true, force: true });
          if (existed) removedPaths += 1;
        }
        for (const dir of candidates) if (await this.pathExists(dir)) remaining.push(dir);
      }
      layers.credentials = { status: remaining.length === 0 ? "ok" : "failed", removedDirectories: removedPaths, remaining: remaining.length };
      if (remaining.length > 0) throw new Error("credentials_remaining");
    } catch {
      throw fail("credentials", "purge_credentials_failed", "Não foi possível apagar as credenciais da sessão desta conexão.", 500);
    }

    // 7. Storage: somente objetos do prefixo `<connectionId>/`.
    let deletedObjects = 0;
    try {
      for (let round = 0; round < 1000; round += 1) {
        const rows = await this.supabase.listConnectionMediaObjects(connectionId, 500);
        const paths = (Array.isArray(rows) ? rows : [])
          .map((row) => (typeof row === "string" ? row : row?.storage_path))
          .filter((path) => typeof path === "string");
        if (paths.length === 0) break;
        if (paths.some((path) => !path.startsWith(`${connectionId}/`))) throw new Error("media_path_out_of_scope");
        await this.supabase.deleteConnectionMediaObjects(connectionId, paths);
        deletedObjects += paths.length;
        if (round === 999) throw new Error("media_purge_round_limit");
      }
      const leftovers = await this.supabase.listConnectionMediaObjects(connectionId, 1);
      const remaining = Array.isArray(leftovers) ? leftovers.length : 0;
      layers.storage = { status: remaining === 0 ? "ok" : "failed", deletedObjects, remaining };
      if (remaining > 0) throw new Error("storage_objects_remaining");
    } catch {
      layers.storage = { ...(layers.storage ?? {}), deletedObjects };
      throw fail("storage", "purge_storage_failed", "Falha ao apagar os arquivos de mídia desta conexão no Storage. Conversas e mensagens ainda não foram apagadas; tente novamente.", 502);
    }

    // 8. Banco: RPC atômica (mensagens → conversas → pedidos de envio → conexão).
    let database;
    try {
      database = await this.supabase.purgeConnectionData(connectionId, phone);
      layers.database = {
        status: "ok",
        alreadyDeleted: database?.already_deleted === true,
        deleted: database?.counts ?? null,
        customersPreserved: database?.customers_preserved ?? null,
      };
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "purge_rpc_failed";
      layers.database = { status: "failed", reason: code };
      if (code === "primary_connection_protected") {
        throw fail("database", "primary_connection_protected", "A conexão principal é protegida e não pode ser excluída.", 409);
      }
      const blocked = code === "purge_blocked";
      throw fail(
        "database",
        blocked ? "purge_blocked" : "purge_database_failed",
        blocked
          ? "Há registros que não podem ser atribuídos com segurança a esta conexão. A exclusão foi bloqueada."
          : "Falha ao apagar conversas e mensagens no banco de dados. Nenhum dado relacional foi removido; tente novamente.",
        blocked ? 409 : 502,
        error?.report ? { report: error.report } : {},
      );
    }

    // 9. Verificação final de todas as camadas.
    try {
      const after = await this.supabase.getConnectionPurgeState(connectionId);
      const r = after?.report ?? {};
      const dbClean = after?.exists === false && Number(r.conversations ?? 0) === 0 && Number(r.messages ?? 0) === 0
        && Number(r.storage_objects ?? 0) === 0 && Number(r.origin_outside_connection_messages ?? 0) === 0;
      const journalLeft = (await this.journal.countMatching(owns)).matching;
      const receiptsLeft = (await this.outboundReceipts.countMatching(owns)).matching;
      const dirsLeft = [];
      if (organizationDeletion && connectionId === this.config.connectionId) {
        const preserved = new Set([".ingestion", ".outbound", "connections", ".connections"]);
        dirsLeft.push(...(await this.fsOps.readdir(this.config.authDir)).filter((entry) => !preserved.has(entry)));
      } else {
        for (const dir of connectionAuthDirCandidates(this.config.authDir, connectionId, this.config.connectionId ?? null)) {
          if (await this.pathExists(dir)) dirsLeft.push(dir);
        }
      }
      const queued = this.mediaQueue.some((item) => item.session?.connectionId === connectionId);
      layers.verification = {
        status: dbClean && journalLeft === 0 && receiptsLeft === 0 && dirsLeft.length === 0 && !queued ? "ok" : "failed",
        database: dbClean,
        storageObjects: Number(r.storage_objects ?? 0),
        journalRecords: journalLeft,
        outboundReceipts: receiptsLeft,
        sessionDirectories: dirsLeft.length,
        mediaQueued: queued,
      };
      if (layers.verification.status !== "ok") throw new Error("verification_failed");
    } catch {
      throw fail("verification", "purge_verification_failed", "A verificação final encontrou dados remanescentes desta conexão. A exclusão não foi concluída.", 500);
    }

    // 10. Estado em memória.
    this.sessions.delete(connectionId);
    for (const key of [...this.customerProfileCache.keys()]) {
      if (String(key).startsWith(`${connectionId}:`)) this.customerProfileCache.delete(key);
    }
    this.purgeLocked.delete(connectionId);
    this.purgedConnections.add(connectionId);
    layers.memory = { status: "ok" };

    return {
      ok: true,
      complete: true,
      connectionId,
      alreadyDeleted: layers.validation.alreadyDeletedInDatabase === true || layers.database.alreadyDeleted === true,
      layers,
    };
  }

  async pathExists(path) {
    try {
      await this.fsOps.stat(path);
      return true;
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
  }

  /** Encerra o socket, impede reconexão/pareamento e esquece credenciais em memória. */
  async stopSessionForPurge(connectionId) {
    const session = this.sessions.get(connectionId);
    if (!session) return { status: "ok", wasActive: false };
    const wasActive = Boolean(session.socket || session.connecting || session.connectPromise || session.authState);
    session.stopping = true;
    session.disabled = true;
    session.invalidateConfiguredIdentity();
    session.clearReconnectTimer();
    session.clearStableOpenTimer();
    session.clearPairingCode();
    await session.releaseLease();
    const endSocket = () => {
      const socket = session.socket;
      session.socket = null;
      session.socketPairingReady = false;
      session.disposeSocket(socket, "WhatsApp connection permanently deleted");
    };
    endSocket();
    if (session.connectPromise) {
      try {
        await promiseWithTimeout(session.connectPromise.catch(() => null), this.config.purgeSessionStopTimeoutMs ?? 15_000);
      } catch {
        throw new Error("session_connect_still_running");
      }
      endSocket();
    }
    session.authState = null;
    session.saveCreds = null;
    session.registered = false;
    session.pairingInFlight.clear();
    session.groupMetadataCache.clear();
    session.recentHistoryRequests.clear();
    session.recentHistorySeeded.clear();
    this.sessions.delete(connectionId);
    if (session.socket || session.connecting) throw new Error("session_still_active");
    return { status: "ok", wasActive };
  }

  async status(connectionId) {
    const session = this.getSession(connectionId);
    if (!session.socket && !session.authState && !session.connecting) {
      session.applyInspection(await session.inspect());
    }
    return session.status();
  }

  /**
   * Envia confirmações de leitura (receipt nodes) para as chaves informadas.
   *
   * Só opera quando a conexão ativa a opção `send_read_receipts`. É melhor
   * esforço e nunca bloqueia a fila: uma falha é relatada, não propagada como
   * erro de envio, e chaves inválidas são ignoradas individualmente.
   */
  async readMessages(connectionId, messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      return { sent: 0, skipped: "empty" };
    }
    const session = this.getSession(connectionId);
    const socket = session.socket;
    if (!socket?.user) {
      return { sent: 0, skipped: "not_connected", reason: "session_not_connected" };
    }

    const valid = [];
    for (const item of messages) {
      if (
        !item ||
        typeof item.remoteJid !== "string" ||
        !item.remoteJid ||
        typeof item.id !== "string" ||
        !item.id
      ) {
        continue;
      }
      const key = { remoteJid: item.remoteJid, id: item.id };
      if (item.participant && typeof item.participant === "string" && item.participant) {
        key.participant = item.participant;
      }
      valid.push(key);
    }
    if (valid.length === 0) {
      return { sent: 0, skipped: "invalid_keys" };
    }

    // A opção deve estar ativa para a conexão; o default é off.
    let enabled = false;
    try {
      enabled = (await this.supabase.getReadReceiptsEnabled(connectionId)) === true;
    } catch {
      // Falha de leitura da configuração: não enviar, não bloquear.
      enabled = false;
    }
    if (!enabled) {
      return { sent: 0, skipped: "disabled" };
    }

    try {
      if (typeof socket.readMessages === "function") {
        // await para que falhas de envio reais (async) sejam capturadas pelo
        // try/catch abaixo — sem isso o envio é fire-and-forget e falsamente
        // relatado como enviado mesmo quando falha.
        await socket.readMessages(valid);
      } else {
        return { sent: 0, skipped: "not_supported" };
      }
      return { sent: valid.length, skipped: null };
    } catch (error) {
      this.logger.warn(
        `Failed to send read receipts for connection ${connectionId}: ${String(error?.message ?? error)}`,
        "Read receipt send failed.",
      );
      return { sent: 0, skipped: "error", reason: String(error?.message ?? error) };
    }
  }

  async disconnect(connectionId) {
    return this.getSession(connectionId).disconnect();
  }

  async reconnect(connectionId) {
    return this.getSession(connectionId).reconnect();
  }

  async reset(connectionId, confirm = false) {
    return this.getSession(connectionId).reset({ confirm });
  }

  async listStatus() {
    return [...this.sessions.values()].map((session) => session.status());
  }

  async shutdown() {
    this.stopping = true;
    if (this.mediaCleanupTimer) clearInterval(this.mediaCleanupTimer);
    this.mediaCleanupTimer = null;
    if (this.outboundReceiptsTimer) clearInterval(this.outboundReceiptsTimer);
    this.outboundReceiptsTimer = null;
    if (this.sessionWatchdogTimer) clearInterval(this.sessionWatchdogTimer);
    this.sessionWatchdogTimer = null;
    await Promise.all([...this.sessions.values()].map((session) => session.shutdown()));
    await this.journal.stop();
    await this.outboundReceipts.stop();
  }

  ready() {
    if (this.stopping) return { ready: false, reason: "stopping" };
    if (!this.journal.healthy) return { ready: false, reason: "ingestion_journal_unhealthy" };
    if (!this.outboundReceipts.healthy) return { ready: false, reason: "outbound_journal_unhealthy" };
    return { ready: true };
  }

  publicHealth() {
    return {
      ok: this.journal.healthy && this.outboundReceipts.healthy,
      ready: this.ready().ready,
    };
  }

  diagnostics() {
    return {
      ...this.health(),
      instanceId: this.instanceId,
      ready: this.ready().ready,
      stopping: this.stopping,
      sessions: [...this.sessions.values()].map((session) => session.status()),
    };
  }

  health() {
    return {
      ok: this.journal.healthy && this.outboundReceipts.healthy,
      ingestionPending: this.journal.pending,
      ingestionRecovered: this.journal.recovered,
      ingestionUnreadable: this.journal.unreadable,
      multiSession: this.config.multiSession,
      connections: this.sessions.size,
      reconnects: this.metrics.reconnects,
      sessionConflicts: this.metrics.sessionConflicts,
      leaseConflicts: this.metrics.leaseConflicts,
      leaseFenced: this.metrics.leaseFenced,
      badSessionCloses: this.metrics.badSessionCloses,
      credsRestoredFromBackup: this.metrics.credsRestoredFromBackup,
      credsSaveFailures: this.metrics.credsSaveFailures,
      zombieSocketsRecovered: this.metrics.zombieSocketsRecovered,
      ingestionSucceeded: this.metrics.ingestionSucceeded,
      ingestionFailed: this.metrics.ingestionFailed,
      ingestionSkipped: this.metrics.ingestionSkipped,
      protocolControlIgnored: this.metrics.protocolControlIgnored,
      messageMutationsApplied: this.metrics.messageMutationsApplied,
      deliveryStatusUpdates: this.metrics.deliveryStatusUpdates,
      outboundUnknownOutcomes: this.metrics.outboundUnknownOutcomes,
      historyBatches: this.metrics.historyBatches,
      historyRecoveryRequests: this.metrics.historyRecoveryRequests,
      historyMessagesReceived: this.metrics.historyMessagesReceived,
      contactsReceived: this.metrics.contactsReceived,
      contactSyncBatches: this.metrics.contactSyncBatches,
      contactNamesUpdated: this.metrics.contactNamesUpdated,
      contactSyncFailed: this.metrics.contactSyncFailed,
      liveBatches: this.metrics.liveBatches,
      liveMessagesReceived: this.metrics.liveMessagesReceived,
      liveNotifyBatches: this.metrics.liveNotifyBatches,
      liveAppendBatches: this.metrics.liveAppendBatches,
      liveFromMeMessages: this.metrics.liveFromMeMessages,
      liveInboundMessages: this.metrics.liveInboundMessages,
      liveRequestIdBatches: this.metrics.liveRequestIdBatches,
      liveRequestIdFromMeMessages: this.metrics.liveRequestIdFromMeMessages,
      outboundSent: this.metrics.outboundSent,
      outboundPersistFailures: this.metrics.outboundPersistFailures,
      lastUpsertAt: this.metrics.lastUpsertAt,
      lastUpsertType: this.metrics.lastUpsertType,
      lastUpsertCount: this.metrics.lastUpsertCount,
      lastUpsertFromMeCount: this.metrics.lastUpsertFromMeCount,
      lastUpsertRequestId: this.metrics.lastUpsertRequestId,
      lastIngestionAt: this.metrics.lastIngestionAt,
      lastConnectedAt: this.metrics.lastConnectedAt,
      pairingCodes: this.metrics.pairingCodes,
      restoreSkipped: this.metrics.restoreSkipped,
      mediaQueueDepth: this.mediaQueue.length,
      activeMediaDownloads: this.activeMediaDownloads,
      mediaQueued: this.metrics.mediaQueued,
      mediaDownloaded: this.metrics.mediaDownloaded,
      mediaDownloadFailed: this.metrics.mediaDownloadFailed,
      mediaDownloadSkipped: this.metrics.mediaDownloadSkipped,
    };
  }
}
