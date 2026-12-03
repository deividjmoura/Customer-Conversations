import { createHash } from "node:crypto";

export const VALIDATION_REASONS = new Set([
  "invalid_message", "invalid_connection_id", "invalid_external_message_id", "invalid_direction",
  "invalid_message_type", "invalid_sent_at", "invalid_source", "invalid_chat_type",
  "invalid_chat_jid", "invalid_customer_phone", "invalid_sender_jid", "not_authorized",
  "connection_not_found_or_invalid",
]);
export function validationReason(event) {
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
  return {
    connection: createHash("sha256").update(String(connectionId)).digest("hex").slice(0, 16),
    origin: ["live", "history", "outbound"].includes(origin) ? origin : "unknown",
    chatType: ["direct", "group", "broadcast"].includes(event?.chat_type) ? event.chat_type : "unknown",
    messageType: ["text", "image", "audio", "video", "document"].includes(event?.message_type) ? event.message_type : "unknown",
    rpcStatus: Number.isInteger(error?.status) ? error.status : null,
    sqlstate: typeof error?.sqlstate === "string" && /^[0-9A-Z]{5}$/.test(error.sqlstate) ? error.sqlstate : null,
    validationCode: VALIDATION_REASONS.has(error?.code) ? error.code : "rpc_failure",
    reason: VALIDATION_REASONS.has(error?.reason) ? error.reason : validationReason(event ?? {}) ?? "unclassified",
  };
}
