import { createHash } from "node:crypto";

export const VALIDATION_REASONS = new Set([
  "invalid_message", "invalid_connection_id", "invalid_external_message_id", "invalid_direction",
  "invalid_message_type", "invalid_sent_at", "invalid_source", "invalid_chat_type",
  "invalid_chat_jid", "invalid_customer_phone", "invalid_sender_jid", "not_authorized",
  "connection_not_found_or_invalid", "media_download_failed", "unsupported_media_type",
  "identity_mapping_pending", "ingestion_origin_unverified", "normalization_failed",
  "retry_exhausted",
]);
export function validationReason(event) {
  // A missing normalized event is not proof of an invalid WhatsApp stanza ID.
  // Raw Baileys records can be waiting for LID/identity mapping or can fail
  // normalization for another reason; keep that distinction in diagnostics.
  if (!event || typeof event !== "object") return null;
  if (typeof event.external_message_id !== "string" || !event.external_message_id.trim() || event.external_message_id.length > 200) return "invalid_external_message_id";
  if (!["inbound", "outbound"].includes(event.direction)) return "invalid_direction";
  if (!["text", "image", "audio", "video", "document"].includes(event.message_type)) return "invalid_message_type";
  if (!Number.isFinite(Date.parse(event.sent_at))) return "invalid_sent_at";
  if (!["live", "history"].includes(event.source)) return "invalid_source";
  if (!["direct", "group", "broadcast"].includes(event.chat_type)) return "invalid_chat_type";
  if (event.chat_type === "direct" && !/^\+[1-9][0-9]{7,14}$/.test(event.customer_phone ?? "")) return "invalid_customer_phone";
  const pattern = { direct: /^[1-9][0-9]{7,14}@s\.whatsapp\.net$/, group: /^[0-9-]+@g\.us$/, broadcast: /^[0-9-]+@broadcast$/ }[event.chat_type];
  if (!pattern.test(event.chat_jid ?? "")) return "invalid_chat_jid";
  return null;
}
export function persistenceDiagnostic(connectionId, event, error, origin) {
  const normalizedEvent = event && typeof event === "object";
  const knownCode = VALIDATION_REASONS.has(error?.code) ? error.code : null;
  const knownReason = VALIDATION_REASONS.has(error?.reason) ? error.reason : null;
  const derivedReason = normalizedEvent ? validationReason(event) : null;
  const reasonFromCode = knownCode && knownCode !== "invalid_message" ? knownCode : null;
  const journalTerminalReason =
    VALIDATION_REASONS.has(error?.journalTerminalReason)
    || (typeof error?.journalTerminalReason === "string" && /^http_4\d{2}$/.test(error.journalTerminalReason))
      ? error.journalTerminalReason
      : null;
  return {
    connection: createHash("sha256").update(String(connectionId)).digest("hex").slice(0, 16),
    origin: ["live", "history", "outbound"].includes(origin) ? origin : "unknown",
    chatType: ["direct", "group", "broadcast"].includes(event?.chat_type) ? event.chat_type : "unknown",
    messageType: ["text", "image", "audio", "video", "document"].includes(event?.message_type) ? event.message_type : "unknown",
    rpcStatus: Number.isInteger(error?.status) ? error.status : null,
    sqlstate: typeof error?.sqlstate === "string" && /^[0-9A-Z]{5}$/.test(error.sqlstate) ? error.sqlstate : null,
    validationCode: knownCode ?? "rpc_failure",
    journalQuarantined: error?.journalQuarantined === true,
    reason: knownReason ?? journalTerminalReason ?? derivedReason ?? reasonFromCode ?? (normalizedEvent ? "unclassified" : "event_not_normalized"),
  };
}


const SAFE_MEDIA_ERROR_NAMES = new Set([
  "Error", "TypeError", "RangeError", "SyntaxError", "DOMException",
  "TimeoutError", "AbortError", "AggregateError", "Boom",
]);
const SAFE_MEDIA_ERROR_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "EAI_AGAIN",
  "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "ERR_STREAM_PREMATURE_CLOSE",
  "ERR_SOCKET_CLOSED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "ERR_ASSERTION", "media_upload_failed",
]);

/**
 * Extract only allowlisted transport diagnostics. Never log the error message,
 * URL, media key, message payload, phone number or chat JID.
 */
function mediaPayload(message) {
  let node = message?.message;
  for (let index = 0; index < 6; index += 1) {
    const wrapped = node?.ephemeralMessage?.message
      ?? node?.viewOnceMessage?.message
      ?? node?.viewOnceMessageV2?.message
      ?? node?.viewOnceMessageV2Extension?.message
      ?? node?.documentWithCaptionMessage?.message
      ?? node?.deviceSentMessage?.message;
    if (!wrapped) break;
    node = wrapped;
  }
  for (const key of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (node?.[key]) return node[key];
  }
  return null;
}

function mediaKeyShape(message) {
  const key = mediaPayload(message)?.mediaKey;
  if (Buffer.isBuffer(key)) return { kind: "buffer", length: key.length };
  if (key instanceof Uint8Array) return { kind: "uint8array", length: key.byteLength };
  if (typeof key === "string") return { kind: "string", length: key.length };
  if (key && typeof key === "object") {
    const keys = Object.keys(key);
    const byteObject = keys.length === 32 && keys.every((name, index) =>
      name === String(index) && Number.isInteger(key[name]) && key[name] >= 0 && key[name] <= 255);
    if (byteObject) return { kind: "numeric-object", length: 32 };
    if (key.type === "BufferBase64" && typeof key.data === "string") return { kind: "buffer-base64", length: Buffer.from(key.data, "base64").length };
    return { kind: "object", length: null };
  }
  return { kind: "missing", length: null };
}

export function mediaFailureDiagnostic(error, stage, message) {
  const chain = [];
  const pending = [error];
  const seen = new Set();
  while (pending.length > 0 && chain.length < 6) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    chain.push(current);
    if (current.cause) pending.push(current.cause);
    if (Array.isArray(current.errors)) pending.push(...current.errors.slice(0, 4));
  }

  const rawName = chain.find((entry) => typeof entry.name === "string")?.name;
  const rawCode = chain.find((entry) => typeof entry.code === "string" && SAFE_MEDIA_ERROR_CODES.has(entry.code))?.code;
  const rawStatus = chain.map((entry) =>
    entry.status ?? entry.statusCode ?? entry.output?.statusCode,
  ).find((value) => Number.isInteger(value) && value >= 100 && value <= 599);
  const retryResult = chain.map((entry) => {
    if (typeof entry.message !== "string") return null;
    return /^Media re-upload failed by device \((SUCCESS|DECRYPTION_ERROR|NOT_FOUND|GENERAL_ERROR)\)$/.exec(entry.message)?.[1] ?? null;
  }).find(Boolean) ?? null;
  const safeMessages = chain.map((entry) => typeof entry.message === "string" ? entry.message : "");
  const mediaFailureClass = safeMessages.some((value) =>
    /unsupported state or unable to authenticate data|ERR_OSSL_BAD_DECRYPT|bad decrypt/i.test(value))
    ? "media_retry_decryption_failed"
    : safeMessages.some((value) => /failed to fetch stream/i.test(value))
      ? "media_cdn_fetch_failed"
      : safeMessages.some((value) => /terminated|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET/i.test(value))
        ? "media_transport_failed"
        : retryResult
          ? "media_device_reupload_rejected"
          : Number.isInteger(rawStatus) && rawStatus >= 500
            ? "media_http_server_error"
            : Number.isInteger(rawStatus) && [403, 404, 410].includes(rawStatus)
              ? "media_http_expired_or_denied"
              : "unclassified";
  const keyShape = mediaKeyShape(message);

  return {
    mediaStage: stage === "upload" ? "upload" : "download",
    mediaErrorName: typeof rawName === "string" && SAFE_MEDIA_ERROR_NAMES.has(rawName) ? rawName : "Unknown",
    mediaErrorCode: typeof rawCode === "string" ? rawCode : "unclassified",
    mediaHttpStatus: Number.isInteger(rawStatus) ? rawStatus : null,
    mediaRetryResult: retryResult,
    mediaFailureClass,
    mediaKeyKind: keyShape.kind,
    mediaKeyLength: keyShape.length,
  };
}


/**
 * Rate-limit repeated, equivalent diagnostic events without losing a count of
 * suppressed messages. Keys must contain only sanitized identifiers.
 */
export function createDiagnosticRateLimiter({
  intervalMs = 60_000,
  maxKeys = 500,
  now = Date.now,
} = {}) {
  const entries = new Map();
  return (key) => {
    const safeKey = String(key);
    const timestamp = now();
    const current = entries.get(safeKey);
    if (!current || timestamp - current.lastLoggedAt >= intervalMs) {
      const suppressed = current?.suppressed ?? 0;
      entries.delete(safeKey);
      entries.set(safeKey, { lastLoggedAt: timestamp, suppressed: 0 });
      while (entries.size > maxKeys) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      return { allowed: true, suppressed };
    }
    current.suppressed += 1;
    return { allowed: false, suppressed: current.suppressed };
  };
}
