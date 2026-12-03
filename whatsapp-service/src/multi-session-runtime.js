import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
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
import { normalizeBaileysContactName, normalizeBaileysMessage } from "./normalize.js";
import { validateOutboundMedia } from "./media-validation.js";
import { transcodeWebmToOgg } from "./audio-transcode.js";
import { ownerIdentityMatchesPhone } from "./identity.js";
import { promiseWithTimeout } from "./http-helpers.js";
import {
  buildIdentityDecision,
  identityIsVerified,
  reconnectDelayMs,
  settleInBatches,
  shouldReconnect,
  shouldResetUnregisteredAuth,
  requiresResetConfirmation,
  MAX_RECONNECT_ATTEMPTS,
} from "./lifecycle.js";
import {
  PairingError,
  SESSION_MARKERS,
  decideRestore,
  isConnectionId,
  pairingCodeReusable,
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
  rm,
  mkdir,
  readdir,
  existsSync: fsExistsSync,
};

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
    this.registered = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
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
    this.historyMessages = 0;
    this.liveMessages = 0;
    this.ignoredHistoryEvents = 0;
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
    const [hasCredentials, disabled, loggedOut, identityRejected] = await Promise.all([
      this.hasCredentials(),
      this.readMarker(SESSION_MARKERS.disabled),
      this.readMarker(SESSION_MARKERS.loggedOut),
      this.readMarker(SESSION_MARKERS.identityRejected),
    ]);
    const registered = hasCredentials ? await this.readRegisteredFlag() : false;
    return { hasCredentials, registered, disabled, loggedOut, identityRejected };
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

  async clearAuthDirectory() {
    if (this.legacy && typeof this.fsOps.readdir === "function") {
      await this.fsOps.mkdir(this.authDir, { recursive: true });
      const entries = await this.fsOps.readdir(this.authDir);
      for (const entry of entries) {
        if (entry === "connections") continue;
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
    try {
      this.clearReconnectTimer();
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      this.authState = state;
      this.saveCreds = saveCreds;
      this.registered = Boolean(state.creds?.registered);

      if (this.socket) {
        const previous = this.socket;
        this.socket = null;
        this.socketPairingReady = false;
        try {
          previous.end(new Error("Replacing stale WhatsApp socket"));
        } catch {
          // Socket already closed.
        }
      }

      const version = await this.runtime.resolveVersion();
      const socket = this.makeSocket({
        ...(version ? { version } : {}),
        // Cache apenas em memória as leituras repetidas das chaves Signal.
        // O store original continua responsável por persistir cada escrita no volume.
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, this.logger),
        },
        logger: this.logger,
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
      this.registered = Boolean(state.creds.registered);
      try {
        await saveCreds();
      } catch {
        this.logger.error("WhatsApp credential persistence failed.");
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

    socket.ev.on("messaging-history.set", async ({ messages, contacts, syncType, isLatest, progress }) => {
      if (socket !== this.socket) return;
      const count = Array.isArray(messages) ? messages.length : 0;
      this.historyMessages += count;
      this.runtime.metrics.historyBatches += 1;
      this.runtime.metrics.historyMessagesReceived += count;
      this.logger.info("WhatsApp history sync received.", {
        connectionId: this.connectionId,
        messages: count,
        syncType: syncType ?? null,
        isLatest: isLatest ?? null,
        progress: progress ?? null,
      });
      // A lista de contatos faz parte do próprio evento de histórico. Ela deve
      // ser processada junto com as mensagens, não descartada silenciosamente.
      await this.runtime.ingest(this, messages, "history");
      await this.runtime.syncContacts(this, contacts);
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
      if (requestId) {
        // Upserts com requestId são resends solicitados pelo aparelho. Os
        // placeholders devem ser ignorados, mas mensagens reais enviadas por
        // esta conta (fromMe) precisam chegar ao banco — inclusive mensagens
        // enviadas de outro dispositivo vinculado. A RPC de ingestão é
        // idempotente pela chave (conversation_id, external_message_id), então
        // a duplicidade com o caminho de confirmação de envio é inofensiva.
        const ownMessages = batch.filter((message) => message?.key?.fromMe === true);
        this.runtime.metrics.liveRequestIdFromMeMessages += ownMessages.length;
        if (ownMessages.length) {
          await this.runtime.ingest(this, ownMessages, "live");
        }
        return;
      }
      await this.runtime.ingest(this, batch, "live");
    });
  }

  async handleOpen(socket) {
    clearTimeout(this.codeTimer);
    try {
      const configuredPhone = await this.runtime.getConfiguredPhone(this.connectionId);
      const authenticatedJids = [socket.user?.id, socket.user?.lid].filter(Boolean);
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
          await this.setStatus("error");
        } else {
          this.logger.error("WhatsApp identity unavailable; connection will retry.", {
            connectionId: this.connectionId,
          });
        }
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
      this.loggedOut = false;
      this.reconnectAttempts = 0;
      this.lastConnectedAt = new Date().toISOString();
      this.runtime.metrics.lastConnectedAt = this.lastConnectedAt;
      await this.removeMarker(SESSION_MARKERS.loggedOut);
      this.logger.info("WhatsApp session connected and identity verified.", {
        connectionId: this.connectionId,
      });
      await this.setStatus("connected");
    } catch {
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
    this.socket = null;
    this.socketPairingReady = false;
    this.registered = Boolean(state.creds.registered);

    const disconnectError = lastDisconnect?.error;
    const statusCandidates = [
      disconnectError?.output?.statusCode,
      disconnectError?.statusCode,
    ];
    const statusCode = statusCandidates.find((value) => Number.isInteger(value)) ?? null;
    this.lastCloseCode = statusCode;
    const loggedOut = statusCode === DisconnectReason.loggedOut;
    this.clearPairingCode();
    this.logger.error({
      connectionId: this.connectionId,
      statusCode: this.lastCloseCode,
      registered: Boolean(state.creds?.registered),
      hasIdentity: Boolean(state.creds?.me),
      isNewLogin: this.lastPairingIsNewLogin,
      disconnectErrorName: disconnectError instanceof Error ? disconnectError.name : typeof disconnectError,
    }, "WhatsApp connection closed.");

    if (this.disabled) {
      // Explicit disconnect: never reconnect and never rewrite the status
      // chosen by the operator.
      return;
    }

    // WhatsApp Business accounts have a known 516 rejection after pair-success
    // in a current server-side rollout. Repeatedly clearing partial credentials
    // loses the evidence needed to recover and loops forever. Preserve the
    // secondary session's auth directory and stop automatic retries until an
    // operator explicitly retries/resets it after the upstream issue is fixed.
    if (statusCode === 516 && state.creds?.registered !== true) {
      this.disabled = true;
      this.clearReconnectTimer();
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

    if (loggedOut) {
      this.loggedOut = true;
      // Credentials are preserved on purpose. The marker keeps the service
      // from resurrecting an invalidated session on the next boot.
      await this.writeMarker(SESSION_MARKERS.loggedOut);
    }

    const outcome = resolveCloseOutcome({
      statusCode: this.lastCloseCode,
      registered: state.creds.registered,
      loggedOut,
      identityRejected: this.identityRejected,
      attempts: this.reconnectAttempts,
      stopping: this.stopping,
      maxAttempts: MAX_RECONNECT_ATTEMPTS,
    });

    await this.setStatus(outcome.status);

    const immediateRestart =
      this.pendingNewLoginRestart || this.lastCloseCode === DisconnectReason.restartRequired;
    this.pendingNewLoginRestart = false;

    if (outcome.reconnect && shouldReconnect({
      loggedOut,
      identityRejected: this.identityRejected,
      stopping: this.stopping,
      attempts: this.reconnectAttempts,
    })) {
      this.scheduleReconnect({ immediate: immediateRestart });
    } else if (!this.stopping) {
      this.logger.error("WhatsApp reconnect limit reached; manual reconnect required.", {
        connectionId: this.connectionId,
      });
      await this.setStatus("error");
    }
  }

  scheduleReconnect({ immediate = false } = {}) {
    if (this.disabled || this.stopping) return;
    if (!shouldReconnect({
      loggedOut: this.loggedOut,
      identityRejected: this.identityRejected,
      stopping: this.stopping,
      attempts: this.reconnectAttempts,
    })) {
      return;
    }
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
    const previousSocket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.saveCreds = null;
    this.registered = false;
    this.loggedOut = false;
    this.identityRejected = false;
    this.disabled = false;
    this.pendingNewLoginRestart = false;
    this.reconnectAttempts = 0;
    this.clearPairingCode();
    this.clearReconnectTimer();
    try {
      previousSocket?.end(new Error("Resetting WhatsApp pairing state"));
    } catch {
      // Already closed.
    }
    await this.clearAuthDirectory();
    await this.removeMarker(SESSION_MARKERS.disabled);
    await this.removeMarker(SESSION_MARKERS.loggedOut);
    await this.removeMarker(SESSION_MARKERS.identityRejected);
    await this.setStatus("pending");
    return true;
  }

  async resetUnregisteredAuthAndReconnect() {
    if (this.authResetInProgress || this.stopping || this.disabled) return false;
    if (this.registered || this.authState?.creds?.registered === true) return false;
    this.authResetInProgress = true;
    const previousSocket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.registered = false;
    this.clearPairingCode();
    this.reconnectAttempts = 0;
    try {
      try {
        previousSocket?.end(new Error("Resetting incomplete WhatsApp pairing state"));
      } catch {
        // Already closed.
      }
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
    // Valida a identidade da conexão antes de qualquer limpeza de credenciais.
    // Um telefone incorreto ou falha no lookup nunca pode apagar uma sessão existente.
    let configuredPhone;
    try {
      configuredPhone = await this.runtime.getConfiguredPhone(this.connectionId);
    } catch (error) {
      if (error instanceof PairingError) throw error;
      logPairingStageFailure(this.logger, this.connectionId, "get_configured_phone", error);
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
    this.disabled = true;
    this.loggedOut = false;
    this.identityRejected = false;
    this.reconnectAttempts = 0;
    clearTimeout(this.codeTimer);
    this.clearPairingCode();
    this.clearReconnectTimer();

    const socket = this.socket;
    this.socket = null;
    this.socketPairingReady = false;
    try {
      socket?.end(new Error("WhatsApp connection disconnected by operator"));
    } catch {
      // Already closed.
    }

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
    this.disabled = false;
    this.loggedOut = false;
    this.identityRejected = false;
    this.reconnectAttempts = 0;
    this.lastCloseCode = null;
    await this.removeMarker(SESSION_MARKERS.disabled);
    await this.removeMarker(SESSION_MARKERS.loggedOut);
    await this.removeMarker(SESSION_MARKERS.identityRejected);
    if (this.socket) {
      const previous = this.socket;
      this.socket = null;
      try {
        previous.end(new Error("WhatsApp reconnect requested"));
      } catch {
        // Already closed.
      }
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

    const previous = this.socket;
    const previousAuthState = this.authState;
    this.authResetInProgress = true;
    this.socket = null;
    this.socketPairingReady = false;
    this.authState = null;
    this.registered = false;
    this.identityRejected = false;
    this.loggedOut = false;
    this.disabled = false;
    this.reconnectAttempts = 0;
    this.lastCloseCode = null;
    this.clearPairingCode();
    this.clearReconnectTimer();
    try {
      try {
        previous?.end(new Error("Manual WhatsApp authentication reset"));
      } catch {
        // Already closed.
      }
      await this.clearAuthDirectory();
      await this.removeMarker(SESSION_MARKERS.loggedOut);
      await this.removeMarker(SESSION_MARKERS.disabled);
      await this.removeMarker(SESSION_MARKERS.identityRejected);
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
   */
  async sendText(phone, text, options = {}) {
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

    const requestId = options?.requestId ?? null;
    const isForwarded = options?.isForwarded === true;
    const forwardedFromMessageId = options?.forwardedFromMessageId ?? null;
    const jid = `${phone}@s.whatsapp.net`;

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
      if (typeof this.supabase?.claimOutboundTextRequest === "function") {
        const requestHash = createHash("sha256")
          .update(phone)
          .update(Buffer.from([0]))
          .update(text)
          .update(Buffer.from([0]))
          .update(isForwarded ? "forwarded" : "direct")
          .update(Buffer.from([0]))
          .update(forwardedFromMessageId ?? "")
          .digest("hex");

        let claim;
        try {
          claim = await this.supabase.claimOutboundTextRequest(this.connectionId, requestId, requestHash);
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
          return {
            messageId: claim.messageId,
            conversationPhone: `+${phone}`,
            duplicate: true,
          };
        }
        if (claim?.claimed !== true) {
          throw new PairingError(
            "text_request_in_progress",
            "Esta mensagem já está sendo processada. Confira a conversa antes de tentar novamente.",
            409,
          );
        }
      }
    }

    const messagePayload = isForwarded
      ? { text, contextInfo: { isForwarded: true, forwardingScore: 1 } }
      : { text };

    let result;
    try {
      result = await promiseWithTimeout(
        this.socket.sendMessage(jid, messagePayload),
        30_000,
      );
    } catch (error) {
      // Só libera a chave se o erro provar explicitamente que nada foi
      // transmitido ao WhatsApp; quedas/timeouts após invocar sendMessage são
      // ambíguos e mantêm a reivindicação pendente para evitar entrega dupla.
      if (
        requestId !== null &&
        error?.notTransmitted === true &&
        typeof this.supabase?.releaseOutboundTextRequest === "function"
      ) {
        await this.supabase.releaseOutboundTextRequest(this.connectionId, requestId).catch(() => {});
      }
      this.logger.warn("WhatsApp outbound message request failed or timed out.", {
        connectionId: this.connectionId,
      });
      throw new PairingError(
        "send_failed",
        "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    const messageId = typeof result?.key?.id === "string" ? result.key.id : null;
    if (!messageId) {
      throw new PairingError(
        "send_message_id_missing",
        "O WhatsApp não confirmou o identificador da mensagem enviada.",
        502,
      );
    }

    const event = normalizeBaileysMessage(result);
    if (!event) {
      throw new PairingError(
        "send_persist_unverified",
        "A mensagem pode ter sido enviada, mas não foi possível confirmar sua persistência. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    try {
      // Persistência síncrona antes do aceite. O listener messages.upsert
      // também pode ingerir este evento; a RPC deduplica IDs estáveis.
      await this.supabase.ingest(this.connectionId, { ...event, source: "live" });
      this.runtime.metrics.outboundSent += 1;
    } catch {
      this.runtime.metrics.outboundPersistFailures += 1;
      this.logger.warn("Outbound WhatsApp message persistence failed.", {
        connectionId: this.connectionId,
      });
      throw new PairingError(
        "send_persist_failed",
        "A mensagem pode ter sido enviada, mas não foi possível confirmar sua gravação. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    if (isForwarded && typeof this.supabase?.markMessageForwarded === "function") {
      try {
        await this.supabase.markMessageForwarded(
          this.connectionId,
          event.chat_jid ?? jid,
          messageId,
          forwardedFromMessageId,
        );
      } catch {
        this.logger.warn("Outbound forwarded metadata persistence failed.", {
          connectionId: this.connectionId,
        });
      }
    }

    if (requestId !== null && typeof this.supabase?.completeOutboundTextRequest === "function") {
      try {
        await this.supabase.completeOutboundTextRequest(this.connectionId, requestId, messageId);
      } catch {
        this.logger.warn("Outbound text idempotency completion failed.", {
          connectionId: this.connectionId,
        });
        throw new PairingError(
          "text_request_completion_pending",
          "A mensagem foi enviada, mas a confirmação final ficou pendente. Confira a conversa antes de tentar novamente.",
          502,
        );
      }
    }

    return { messageId, conversationPhone: event.customer_phone };
  }

  async sendMedia(phone, media) {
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

    const jid = `${phone}@s.whatsapp.net`;
    const isForwarded = media.isForwarded === true;
    const forwardedFromMessageId = media.forwardedFromMessageId ?? null;

    let claim;
    try {
      claim = await this.supabase.claimOutboundMediaRequest(
        this.connectionId,
        media.requestId,
        media.requestHash,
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
        conversationPhone: `+${phone}`,
        mediaStored,
        duplicate: true,
      };
    }
    if (claim?.claimed !== true) {
      throw new PairingError(
        "media_request_in_progress",
        "Este anexo já está sendo processado. Confira a conversa antes de tentar enviá-lo novamente.",
        409,
      );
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
      }
      this.logger.warn("WhatsApp outbound media request failed or timed out.", {
        connectionId: this.connectionId,
        mediaType: media.kind,
      });
      throw new PairingError(
        "send_media_failed",
        "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
        502,
      );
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

    const chatJid = event.chat_jid ?? jid;

    try {
      await this.supabase.ingest(this.connectionId, { ...event, source: "live" });
      this.runtime.metrics.outboundSent += 1;
    } catch {
      this.runtime.metrics.outboundPersistFailures += 1;
      this.logger.warn("Outbound WhatsApp media persistence failed.", {
        connectionId: this.connectionId,
        mediaType: media.kind,
      });
      throw new PairingError(
        "send_media_persist_failed",
        "A mídia pode ter sido enviada, mas não foi possível confirmar sua gravação. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    if (isForwarded && typeof this.supabase?.markMessageForwarded === "function") {
      try {
        await this.supabase.markMessageForwarded(
          this.connectionId,
          chatJid,
          messageId,
          forwardedFromMessageId,
        );
      } catch {
        this.logger.warn("Outbound forwarded media metadata persistence failed.", {
          connectionId: this.connectionId,
          mediaType: media.kind,
        });
      }
    }

    let mediaStored = false;
    try {
      await this.supabase.uploadMedia(
        this.connectionId,
        messageId,
        media.buffer,
        {
          mimeType: media.mimeType,
          filename: media.filename,
          isGif: media.isGif === true,
          chatJid,
        },
      );
      mediaStored = true;
    } catch {
      try {
        await this.supabase.setMediaStatus(
          this.connectionId,
          messageId,
          "failed",
          {
            mimeType: media.mimeType,
            filename: media.filename,
            sizeBytes: media.buffer.length,
            isGif: media.isGif === true,
            chatJid,
          },
        );
      } catch {}
      this.logger.warn("Outbound WhatsApp media archive failed after delivery.", {
        connectionId: this.connectionId,
        mediaType: media.kind,
      });
    }

    try {
      await this.supabase.completeOutboundMediaRequest(
        this.connectionId,
        media.requestId,
        messageId,
        mediaStored,
      );
    } catch {
      this.logger.warn("Outbound media idempotency completion failed.", {
        connectionId: this.connectionId,
        mediaType: media.kind,
      });
      throw new PairingError(
        "media_request_completion_pending",
        "A mídia foi enviada, mas a confirmação final ficou pendente. Confira a conversa antes de tentar novamente.",
        502,
      );
    }

    return { messageId, conversationPhone: event.customer_phone, mediaStored };
  }

  status() {
    return {
      connectionId: this.connectionId,
      legacy: this.legacy,
      connected: Boolean(this.socket?.user),
      registered: Boolean(this.authState?.creds?.registered || this.registered),
      ready: Boolean(this.socket && !this.registered),
      lastCloseCode: this.lastCloseCode,
      reconnectAttempts: this.reconnectAttempts,
      pairingPending: Boolean(this.codeState && this.codeState.expiresAt > Date.now()),
      explicitlyDisconnected: this.disabled,
      loggedOut: this.loggedOut,
      identityRejected: this.identityRejected,
      lastConnectedAt: this.lastConnectedAt,
      historyMessages: this.historyMessages,
      liveMessages: this.liveMessages,
    };
  }

  async shutdown() {
    this.stopping = true;
    this.clearReconnectTimer();
    clearTimeout(this.codeTimer);
    this.clearPairingCode();
    try {
      this.socket?.end(undefined);
    } catch {
      // Already closed.
    }
    this.socket = null;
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
  }) {
    this.config = config;
    this.supabase = supabase;
    this.logger = logger;
    this.makeSocket = makeSocket;
    this.fsOps = fsOps;
    this.resolveVersionImpl = resolveVersion;
    this.downloadMedia = downloadMedia;
    this.mediaQueue = [];
    this.activeMediaDownloads = 0;
    this.customerProfileCache = new Map();
    this.sessions = new Map();
    this.stopping = false;
    this.versionPromise = null;
    this.versionCachedAt = 0;
    this.metrics = {
      reconnects: 0,
      ingestionSucceeded: 0,
      ingestionFailed: 0,
      ingestionSkipped: 0,
      historyBatches: 0,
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
   * emprestada de outra conexão. A validação do telefone/texto acontece aqui
   * para que tanto `/send` quanto `/connections/<id>/send` compartilhem o
   * mesmo contrato.
   */
  async send(connectionId, phone, text, options = {}) {
    const normalizedPhone = String(phone ?? "").replace(/\D/g, "");
    const message = typeof text === "string" ? text.replace(/\u0000/g, "").trim() : "";
    if (
      !isConnectionId(connectionId) ||
      !/^[1-9]\d{9,14}$/.test(normalizedPhone) ||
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
    const outcome = await session.sendText(normalizedPhone, message, options);
    return { connectionId: session.connectionId, ...outcome };
  }

  async sendMedia(connectionId, phone, input) {
    const normalizedPhone = String(phone ?? "").replace(/\D/g, "");
    if (
      !isConnectionId(connectionId) ||
      !/^[1-9]\d{9,14}$/.test(normalizedPhone) ||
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
        .update(normalizedPhone)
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
      const outcome = await session.sendMedia(normalizedPhone, {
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

  getSession(connectionId) {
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
    if (this.supabase?.listConnections) {
      try {
        const result = await this.supabase.listConnections();
        if (Array.isArray(result)) rows = result;
      } catch {
        this.logger.error("Could not list WhatsApp connections for restore.");
      }
    }
    const byId = new Map(rows.map((row) => [row.connection_id ?? row.id, row]));
    const targets = new Map();
    const legacy = this.config.connectionId;
    if (isConnectionId(legacy)) targets.set(legacy, byId.get(legacy) ?? null);
    if (this.config.multiSession) {
      for (const row of rows) {
        const id = row.connection_id ?? row.id;
        if (isConnectionId(id) && this.isManaged(id)) targets.set(id, row);
      }
    }
    return { targets, byId };
  }

  async cleanupOrphanedMedia() {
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

  async init() {
    const { targets } = await this.restoreTargets();
    for (const [connectionId, row] of targets) {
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
      this.logger.info("Restoring WhatsApp session.", { connectionId, reason: decision.reason });
      void session.connect().catch(async () => {
        this.logger.error("WhatsApp session restore failed.", { connectionId });
        await session.setStatus("error");
        session.scheduleReconnect();
      });
    }
    if (!this.mediaCleanupTimer && typeof this.supabase?.listOrphanedMedia === "function") {
      void this.cleanupOrphanedMedia();
      this.mediaCleanupTimer = setInterval(() => void this.cleanupOrphanedMedia(), 6 * 60 * 60 * 1000);
      this.mediaCleanupTimer.unref?.();
    }
    return this.listStatus();
  }

  async getConfiguredPhone(connectionId) {
    if (!this.supabase?.getConfiguredPhone) {
      throw new PairingError("supabase_unavailable", "Serviço sem acesso ao Supabase.", 503);
    }
    return this.supabase.getConfiguredPhone(connectionId);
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

  async ingest(session, messages, source) {
    if (!this.supabase?.ingest || !Array.isArray(messages) || messages.length === 0) return;
    const events = [];
    const mediaCandidates = new Map();
    const lidMapping = session.socket?.signalRepository?.lidMapping;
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
            this.logger.warn("Inbound LID-to-phone lookup failed.");
          }
        }

        if (remoteJid.endsWith("@g.us") && !candidate.chatName) {
          let groupName = session.groupMetadataCache.get(remoteJid);
          if (!groupName && typeof session.socket?.groupMetadata === "function") {
            try {
              const metadata = await promiseWithTimeout(session.socket.groupMetadata(remoteJid), 5_000);
              groupName = normalizeBaileysContactName({ name: metadata?.subject });
              if (groupName) session.groupMetadataCache.set(remoteJid, groupName);
            } catch {
              // O nome do grupo é enriquecimento opcional; a mensagem continua válida.
            }
          }
          if (groupName) candidate = { ...candidate, chatName: groupName };
        }

        const event = normalizeBaileysMessage(candidate);
        if (event) {
          events.push(event);
          if (["image", "audio", "video", "document"].includes(event.message_type)) {
            mediaCandidates.set(`${event.chat_jid}:${event.external_message_id}`, {
              message,
              metadata: {
                mimeType: event.media_mime_type,
                filename: event.media_filename,
                sizeBytes: event.media_size_bytes,
                isGif: event.media_is_gif === true,
                chatJid: event.chat_jid,
              },
            });
          }
        } else this.metrics.ingestionSkipped += 1;
      } catch {
        this.metrics.ingestionFailed += 1;
        this.logger.warn(`Inbound ${source} message normalization failed.`);
      }
    }

    const outcomes = await settleInBatches(
      events,
      (event) => this.supabase.ingest(session.connectionId, { ...event, source }),
      5,
    );
    for (let index = 0; index < outcomes.length; index += 1) {
      const outcome = outcomes[index];
      if (outcome.status === "fulfilled") {
        this.metrics.ingestionSucceeded += 1;
        const event = events[index];
        const media = mediaCandidates.get(`${event.chat_jid}:${event.external_message_id}`);
        if (media) this.enqueueMediaDownload(session, event, media.message, media.metadata);
        if (event.is_forwarded === true && typeof this.supabase?.markMessageForwarded === "function") {
          void this.supabase
            .markMessageForwarded(session.connectionId, event.chat_jid, event.external_message_id, null)
            .catch(() => {});
        }
        if (event.direction === "inbound") {
          // Foto/nome nunca podem bloquear a persistência da mensagem.
          void this.syncCustomerProfile(session, event);
        }
      } else {
        this.metrics.ingestionFailed += 1;
        this.logger.warn(`Inbound ${source} message persistence failed.`);
      }
    }
    if (messages.length) {
      session.lastIngestionAt = new Date().toISOString();
      this.metrics.lastIngestionAt = session.lastIngestionAt;
    }
    if (events.length) {
      this.logger.info(`WhatsApp ${source} ingestion batch processed.`, {
        connectionId: session.connectionId,
        received: messages.length,
        eligible: events.length,
        succeeded: outcomes.filter((item) => item.status === "fulfilled").length,
        failed: outcomes.filter((item) => item.status === "rejected").length,
      });
    }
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
      this.activeMediaDownloads += 1;
      void this.downloadAndStoreMedia(item).finally(() => {
        this.activeMediaDownloads -= 1;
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

    try {
      const stream = await this.downloadMedia(
        message,
        "stream",
        {},
        {
          logger: this.logger,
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
      await this.supabase.uploadMedia(
        session.connectionId,
        event.external_message_id,
        Buffer.concat(chunks, totalBytes),
        { ...metadata, mimeType: metadata.mimeType || "application/octet-stream" },
      );
      this.metrics.mediaDownloaded += 1;
    } catch (error) {
      const tooLarge = error?.code === "media_too_large";
      if (tooLarge) this.metrics.mediaDownloadSkipped += 1;
      else this.metrics.mediaDownloadFailed += 1;
      await markStatus(tooLarge ? "skipped" : "failed");
      this.logger.warn("WhatsApp media download failed.", {
        connectionId: session.connectionId,
        mediaType: event.message_type,
        code: tooLarge ? "media_too_large" : typeof error?.code === "string" ? error.code.slice(0, 40) : "download_failed",
      });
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

  async status(connectionId) {
    const session = this.getSession(connectionId);
    if (!session.socket && !session.authState && !session.connecting) {
      session.applyInspection(await session.inspect());
    }
    return session.status();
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
    await Promise.all([...this.sessions.values()].map((session) => session.shutdown()));
  }

  health() {
    return {
      ok: true,
      multiSession: this.config.multiSession,
      connections: this.sessions.size,
      reconnects: this.metrics.reconnects,
      ingestionSucceeded: this.metrics.ingestionSucceeded,
      ingestionFailed: this.metrics.ingestionFailed,
      ingestionSkipped: this.metrics.ingestionSkipped,
      historyBatches: this.metrics.historyBatches,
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
