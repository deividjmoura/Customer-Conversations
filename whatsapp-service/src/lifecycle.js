// Regras puras de ciclo de vida e identidade da conexão Baileys.
// Extraídas do `index.js` para serem testadas sem socket nem Supabase.
// O `index.js` deve chamar estas funções para manter uma única fonte de verdade.

import { ownerIdentityMatchesPhone } from "./identity.js";

/**
 * Decide se a conexão deve ser reiniciada após um fechamento.
 *
 * - `loggedOut`: o WhatsApp invalidou a sessão (requer novo pareamento).
 *   Nunca reconectar automaticamente.
 * - `identityRejected`: divergência de identidade bloqueou a conexão.
 *   Nunca reconectar automaticamente.
 * - `stopping`: o processo está se encerrando (SIGTERM/SIGINT).
 *   Nunca reconectar.
 *
 * Apenas falhas temporárias (sem os flags acima) devem reconectar.
 */
export const MAX_RECONNECT_ATTEMPTS = 8;
export const MAX_RECONNECT_DELAY_MS = 5 * 60 * 1000;
export const CONFLICT_COOLDOWN_MS = 45_000;
export const MAX_BAD_SESSION_CLOSES = 3;
export const STABLE_OPEN_WINDOW_MS = 60_000;

export const SESSION_STATES = Object.freeze({
  DISCONNECTED: "disconnected",
  CONNECTING: "connecting",
  QR_PENDING: "qr_pending",
  CONNECTED: "connected",
  RECONNECTING: "reconnecting",
  LOGGED_OUT: "logged_out",
  CORRUPTED: "corrupted",
  CONFLICT_PAUSED: "conflict_paused",
});

export function shouldReconnect({
  loggedOut,
  identityRejected,
  corrupted = false,
  stopping,
  attempts = 0,
}) {
  return !loggedOut && !identityRejected && !corrupted && !stopping && attempts < MAX_RECONNECT_ATTEMPTS;
}

export function reconnectDelayMs(attempt, random = Math.random) {
  const exponent = Math.max(0, Math.min(20, Number(attempt) - 1));
  const base = Math.min(5_000 * (2 ** exponent), MAX_RECONNECT_DELAY_MS);
  const jitter = 0.8 + Math.max(0, Math.min(1, random())) * 0.4;
  return Math.min(MAX_RECONNECT_DELAY_MS, Math.round(base * jitter));
}

export function conflictDelayMs(baseMs = CONFLICT_COOLDOWN_MS, random = Math.random) {
  const jitter = 0.85 + Math.max(0, Math.min(1, random())) * 0.3;
  return Math.max(5_000, Math.round(baseMs * jitter));
}

/**
 * Classifies Baileys WebSocket close status codes into deterministic recovery actions.
 * - 401 / 403 (registered): permanent logout/revocation -> never auto-reconnect
 * - 440 (connectionReplaced): another client/instance took the session -> pause & re-check lease
 * - 515 (restartRequired): pairing/stream restart requested by WhatsApp -> immediate reconnect
 * - 500 (badSession): Signal/auth state error -> bounded retries before marking corrupted
 * - 516 (unregistered): Business pairing handshake rejection -> preserve auth & halt
 * - 401 / 408 (unregistered): expired incomplete pairing -> wipe partial auth & restart
 * - 408 / 428 / transient: network timeout or stream close -> exponential backoff + jitter
 */
export function classifyDisconnectReason({ statusCode, registered }) {
  if (statusCode === 516 && registered !== true) {
    return "business_pairing_rejected";
  }
  if (registered !== true && (statusCode === 401 || statusCode === 408)) {
    return "unregistered_expired";
  }
  if (statusCode === 401 || statusCode === 403) {
    return "logged_out";
  }
  if (statusCode === 440) {
    return "conflict_replaced";
  }
  if (statusCode === 515) {
    return "restart_required";
  }
  if (statusCode === 500) {
    return "bad_session";
  }
  return "transient";
}

export function canStartConnection({ connecting, stopping }) {
  return !connecting && !stopping;
}

export async function settleInBatches(items, worker, batchSize = 5) {
  const outcomes = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const batch = items.slice(offset, offset + batchSize);
    outcomes.push(...await Promise.allSettled(batch.map(worker)));
  }
  return outcomes;
}

/**
 * Resolve o status de conexão a ser gravado no banco após um fechamento.
 * `loggedOut` ou divergência de identidade => `error`; falha temporária => `disconnected`.
 */
export function resolveCloseStatus({ loggedOut, identityRejected }) {
  if (loggedOut || identityRejected) return "error";
  return "disconnected";
}

/**
 * Avalia a identidade da sessão autenticada contra o telefone configurado.
 * Retorna `{ verified, reason }`.
 *
 * - LID isolado nunca é prova de identidade (`ownerIdentityMatchesPhone` ignora).
 * - Telefone divergente => `verified: false`, `reason: "identity_mismatch"`.
 * - Telefone válido => `verified: true`.
 * - Falha em obter o telefone configurado => `verified: false`, `reason: "identity_unavailable"`
 *   (não deve ser confundido com divergência de identidade).
 */
export function buildIdentityDecision({ jids, configuredPhone }) {
  if (configuredPhone === null || configuredPhone === undefined || configuredPhone === "") {
    return { verified: false, reason: "identity_unavailable" };
  }
  const verified = ownerIdentityMatchesPhone(jids, configuredPhone);
  return verified
    ? { verified: true, reason: "identity_match" }
    : { verified: false, reason: "identity_mismatch" };
}

export function identityIsVerified(decision) {
  return decision?.verified === true && decision?.reason === "identity_match";
}

/**
 * A pairing-only session may contain partial credentials after requestPairingCode.
 * Reset automatically only for an unregistered session rejected with 401/408.
 * 516 is handled separately because current WhatsApp Business rollouts may reject
 * the pairing handshake after pair-success; credentials must be preserved for diagnosis.
 */
export function shouldResetUnregisteredAuth({ registered, statusCode }) {
  return registered !== true && (statusCode === 401 || statusCode === 408);
}

/** A connected, registered session requires explicit confirmation before reset. */
export function requiresResetConfirmation({ registered, connected, confirm }) {
  return registered === true && connected === true && confirm !== true;
}
