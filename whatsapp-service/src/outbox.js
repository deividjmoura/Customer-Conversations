// Máquina de estados do outbox de envio (migration 0032) em regras puras,
// testáveis sem socket, banco ou timers. O banco replica estas transições em
// private.outbox_transition_allowed; este módulo é a fonte de verdade do
// runtime e do worker de reconciliação.
//
// Estados:
//   pending         -> registrada antes do disparo (socket.sendMessage ainda
//                      não foi invocada, ou o desfecho é desconhecido)
//   sent            -> Baileys confirmou o recebimento no servidor WhatsApp
//   persist_pending -> enviada, mas a gravação na tabela final falhou; o
//                      worker reexecuta SOMENTE a gravação (idempotente)
//   completed       -> fluxo 100% concluído
//   failed          -> falha definitiva antes do envio (seguro reenviar)
//   ambiguous       -> timeout/queda de rede durante o disparo. NUNCA volta
//                      para pending: o reconciliador resolve via eco no
//                      histórico, jamais reenviando automaticamente.

export const OUTBOX_STATES = Object.freeze([
  "pending",
  "sent",
  "persist_pending",
  "completed",
  "failed",
  "ambiguous",
]);

/** Estados que o worker varre periodicamente (claim no banco). */
export const OUTBOX_SWEEP_STATES = Object.freeze([
  "pending",
  "sent",
  "persist_pending",
  "ambiguous",
]);

const OUTBOX_TRANSITIONS = Object.freeze({
  pending: Object.freeze(["sent", "failed", "ambiguous"]),
  sent: Object.freeze(["persist_pending", "completed"]),
  persist_pending: Object.freeze(["completed"]),
  ambiguous: Object.freeze(["sent", "completed", "failed"]),
  completed: Object.freeze([]),
  failed: Object.freeze([]),
});

export function isOutboxState(value) {
  return OUTBOX_STATES.includes(value);
}

export function canTransitionOutbox(from, to) {
  return OUTBOX_TRANSITIONS[from]?.includes(to) === true;
}

/**
 * Classifica o erro do `socket.sendMessage()`:
 * - timeout/queda de rede => `ambiguous` (o WhatsApp pode ter recebido;
 *   reenviar sem checar o histórico poderia duplicar a mensagem);
 * - qualquer outro erro => `failed` (o disparo não aconteceu; reenviar é
 *   seguro e a chave de idempotência pode ser reativada).
 */
export function classifyDispatchError(error) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message === "operation_timeout" ? "ambiguous" : "failed";
}

const OUTBOX_BACKOFF_BASE_MS = 2_000;
const OUTBOX_BACKOFF_MAX_MS = 5 * 60 * 1000;

/**
 * Backoff exponencial com jitter (0.8x–1.2x) para reprocessamento de
 * `persist_pending`/`sent` stale. `attempts` é 1-based (a primeira falha usa
 * attempts=1). O random é injetável para testes determinísticos.
 */
export function outboxRetryDelayMs(attempts, random = Math.random) {
  const exponent = Math.max(0, Math.min(20, Math.trunc(Number(attempts) || 1) - 1));
  const base = Math.min(OUTBOX_BACKOFF_BASE_MS * 2 ** exponent, OUTBOX_BACKOFF_MAX_MS);
  const jitter = 0.8 + Math.max(0, Math.min(1, random())) * 0.4;
  return Math.min(OUTBOX_BACKOFF_MAX_MS, Math.round(base * jitter));
}

/**
 * Decide a ação do worker para uma linha reivindicada, sem tocar em socket:
 * - `pending` stale: o handler que registrou morreu antes de confirmar o
 *   disparo. O estado real é desconhecido => `mark_ambiguous` (nunca
 *   reenviar; o reconciliador resolve pelo eco).
 * - `sent`/`persist_pending`: reexecutar somente a gravação no Supabase
 *   (idempotente por external_message_id) => `replay_persistence`.
 * - `ambiguous`: consultar o histórico/eco antes de decidir =>
 *   `resolve_ambiguous`.
 */
export function outboxSweepAction(row) {
  if (row?.status === "pending") return "mark_ambiguous";
  if (row?.status === "sent" || row?.status === "persist_pending") return "replay_persistence";
  if (row?.status === "ambiguous") return "resolve_ambiguous";
  return "skip";
}

/**
 * Resolve um estado `ambiguous` sem reenvio:
 * - dentro da carência (grace), o eco ainda pode não ter sido ingerido =>
 *   `retry_later`;
 * - eco encontrado no histórico => `completed` (a mensagem chegou ao
 *   WhatsApp e já está persistida pelo caminho normal de upsert);
 * - carência esgotada sem eco => `failed` (provavelmente não entregue; o
 *   reenvio manual é seguro e passa pela reativação da chave).
 */
export function resolveAmbiguousOutcome({ ageMs, graceMs, echoFound }) {
  if (echoFound === true) return "completed";
  if (!Number.isFinite(ageMs) || ageMs < graceMs) return "retry_later";
  return "failed";
}

/** Chave de idempotência aceita pelo banco: 1..200 caracteres úteis. */
export function normalizeOutboxIdempotencyKey(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 200) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Contrato de entrega devolvido ao chamador HTTP após o disparo:
 * - `completed`: enviada e persistida;
 * - `persist_pending`: enviada, gravação ficada para o worker (202);
 * - `ambiguous`: desfecho do disparo desconhecido, reconciliação em curso
 *   (202). O frontend NUNCA deve oferecer reenvio automático nesses casos.
 */
export function deliveryStatusOf(outboxStatus) {
  return outboxStatus === "pending" || outboxStatus === "sent"
    ? "persist_pending"
    : outboxStatus;
}

// ---------------------------------------------------------------------------
// Destinos de envio tipados (individual | group | broadcast)
// ---------------------------------------------------------------------------
// Os padrões de JID são os MESMOS da ingestão (0033) e do outbox (0032):
//   individual -> <telefone>@s.whatsapp.net
//   grupo      -> <números/hífens>@g.us
//   lista      -> <números/hífens>@broadcast (status@broadcast é recusado:
//                 atualização de status não é lista de transmissão)

const DIRECT_JID = /^[1-9][0-9]{7,14}@s\.whatsapp\.net$/;
const GROUP_JID = /^[0-9-]+@g\.us$/;
const BROADCAST_JID = /^[0-9-]+@broadcast$/;

export const SEND_TARGET_TYPES = Object.freeze(["individual", "group", "broadcast"]);

/**
 * Classifica um JID canônico no tipo de conversa correspondente. Devolve
 * `null` para qualquer coisa que não seja um dos três destinos válidos
 * (incluindo `status@broadcast`, que nunca é um destino de envio).
 */
export function classifyJid(jid) {
  if (typeof jid !== "string") return null;
  if (DIRECT_JID.test(jid)) return "individual";
  if (GROUP_JID.test(jid)) return "group";
  if (BROADCAST_JID.test(jid)) return "broadcast";
  return null;
}

/** Tipo de conversa (contrato de ingestão) derivado do JID de destino. */
export function chatTypeForJid(jid) {
  const type = classifyJid(jid);
  if (type === "group") return "group";
  if (type === "broadcast") return "broadcast";
  return "direct";
}

/**
 * Normaliza o destino de envio recebido do HTTP para a forma canônica
 * `{ type, jid, phone? }` ou devolve `null` quando inválido.
 *
 * Formas aceitas (o servidor NUNCA confia cegamente no corpo do navegador:
 * este normalizador só rejeita formatos; a autorização real de qual
 * conversa/JID pode ser usado vem da RPC `send_outbound_target`, que é a
 * única fonte do `jid`/`phone` repassados ao serviço):
 * - `{ type: "individual", phone: "5547..." }` (telefone E.164 sem "+");
 * - `{ type: "group" | "broadcast", jid: "12036...@g.us" }`;
 * - `{ jid: "<qualquer JID canônico>" }` (tipo derivado do JID);
 * - string pura (legado): telefone individual.
 */
export function normalizeSendTarget(target) {
  if (typeof target === "string") {
    const digits = target.replace(/\D/g, "");
    if (!/^[1-9][0-9]{9,14}$/.test(digits)) return null;
    return { type: "individual", jid: `${digits}@s.whatsapp.net`, phone: digits };
  }
  if (!target || typeof target !== "object") return null;

  const jid = typeof target.jid === "string" ? target.jid.trim() : "";
  if (jid) {
    const derived = classifyJid(jid);
    if (!derived) return null;
    const type = target.type ?? derived;
    if (!SEND_TARGET_TYPES.includes(type)) return null;
    // O tipo declarado precisa ser coerente com o JID: um "group" com JID
    // de telefone é manipulação de payload, não um grupo.
    if (type !== derived) return null;
    if (type === "individual") {
      const phone = jid.split("@")[0];
      return { type, jid, phone };
    }
    return { type, jid };
  }

  if (target.type === "individual") {
    const digits = String(target.phone ?? "").replace(/\D/g, "");
    if (!/^[1-9][0-9]{9,14}$/.test(digits)) return null;
    return { type: "individual", jid: `${digits}@s.whatsapp.net`, phone: digits };
  }
  return null;
}