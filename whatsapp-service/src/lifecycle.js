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
export function shouldReconnect({ loggedOut, identityRejected, stopping }) {
  return !loggedOut && !identityRejected && !stopping;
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
