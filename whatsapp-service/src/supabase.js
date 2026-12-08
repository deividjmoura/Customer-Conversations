import { createHash } from "node:crypto";
import { VALIDATION_REASONS } from "./ingestion-diagnostics.js";
// Acesso restrito ao Supabase com a service role do serviço Railway.
// Todas as operações recebem o connection ID explicitamente: o serviço pode
// atender várias conexões e nenhuma chamada pode herdar o ID de outra sessão.

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function mediaExtension(mimeType) {
  const known = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/heic": "heic",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/webm": "webm",
    "video/mp4": "mp4",
    "video/3gpp": "3gp",
    "application/pdf": "pdf",
    "text/plain": "txt",
    "text/csv": "csv",
    "application/rtf": "rtf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  };
  return known[String(mimeType || "").toLowerCase()] ?? null;
}

// RPCs da exclusão definitiva (0039/0041) e os códigos de erro que elas emitem.
const PURGE_RPCS = new Set([
  "protect_whatsapp_primary_connection",
  "get_whatsapp_connection_purge_state",
  "list_whatsapp_connection_media_objects",
  "purge_whatsapp_connection_data",
  "list_whatsapp_connections_pending_deletion",
]);
const PURGE_ERROR_CODES = [
  "primary_connection_protected",
  "purge_verification_failed",
  "connection_not_deleting",
  "phone_confirmation_mismatch",
  "connection_not_found",
  "storage_not_empty",
  "purge_blocked",
  "invalid_purge_request",
  "not_authorized",
];

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Caminho de objeto pertencente EXATAMENTE à conexão: primeiro segmento é o
 * UUID da conexão e nenhum segmento é vazio, `.` ou `..`. Qualquer outro
 * caminho é recusado antes de qualquer chamada ao Storage.
 */
export function isConnectionMediaPath(connectionId, storagePath) {
  if (typeof connectionId !== "string" || !UUID_SEGMENT.test(connectionId)) return false;
  if (typeof storagePath !== "string" || storagePath.length > 1024) return false;
  const parts = storagePath.split("/");
  if (parts.length < 2 || parts[0].toLowerCase() !== connectionId.toLowerCase()) return false;
  return parts.slice(1).every((part) => part !== "" && part !== "." && part !== ".." && !/[\u0000-\u001f]/.test(part));
}

export function createSupabaseRpc(config) {
  const MAX_ATTEMPTS = 4;
  const BASE_DELAY_MS = 500;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Erros transientes (servidor, limite de taxa, rede) são reensaiados com
  // backoff exponencial. Erros de validação (4xx) não são reensaiados. A
  // ingestão é idempotente (on conflict do nothing no RPC), então reensaiar
  // é seguro e evita perder mensagens durante flutuações do Supabase.
  function isTransient(error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") return true;
    const status = error.status;
    if (status == null) return true;
    return status === 429 || (status >= 500 && status < 600);
  }

  async function rpc(name, payload, attempt = 1) {
    let response;
    try {
      response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      // Falha de rede/timeout: reensaiar com backoff se ainda houver tentativas.
      if (isTransient(error) && attempt < MAX_ATTEMPTS) {
        await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
        return rpc(name, payload, attempt + 1);
      }
      const wrapped = new Error(`Supabase RPC ${name} failed (network)`);
      wrapped.cause = error;
      wrapped.status = 502;
      throw wrapped;
    }
    if (!response.ok) {
      // Avoid echoing PostgREST error bodies, which may include submitted data.
      const error = new Error(`Supabase RPC ${name} failed (${response.status})`);
      error.status = response.status;
      const diagnostic = await response.json().catch(() => null);
      if (typeof diagnostic?.code === "string" && /^[0-9A-Z]{5}$/.test(diagnostic.code)) error.sqlstate = diagnostic.code;
      if (VALIDATION_REASONS.has(diagnostic?.message)) error.code = diagnostic.message;
      let details;
      try { details = JSON.parse(diagnostic?.details ?? "null"); } catch { /* Not a structured validation detail. */ }
      if (VALIDATION_REASONS.has(details?.reason)) error.reason = details.reason;
      if (name === "delete_unpaired_whatsapp_connection") {
        const detail = diagnostic;
        const message = typeof detail?.message === "string" ? detail.message : "";
        const knownCodes = [
          "connection_has_conversations",
          "connection_active",
          "phone_confirmation_mismatch",
          "connection_not_found",
        ];
        error.code = knownCodes.find((code) => message.includes(code)) ?? "connection_delete_failed";
      }
      if (PURGE_RPCS.has(name)) {
        const message = typeof diagnostic?.message === "string" ? diagnostic.message : "";
        error.code = PURGE_ERROR_CODES.find((code) => message === code || message.includes(code)) ?? "purge_rpc_failed";
        // DETAIL do Postgres carrega o relatório de escopo (somente contagens).
        let report = null;
        try { report = JSON.parse(diagnostic?.details ?? "null"); } catch { /* Sem relatório estruturado. */ }
        if (report && typeof report === "object" && !Array.isArray(report)) error.report = report;
      }
      if (isTransient(error) && attempt < MAX_ATTEMPTS) {
        await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
        return rpc(name, payload, attempt + 1);
      }
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  return {
    getConfiguredPhone(connectionId = config.connectionId) {
      return rpc("get_baileys_connection_identity", {
        p_connection_id: connectionId,
      });
    },
    getReadReceiptsEnabled(connectionId = config.connectionId) {
      // Opção de envio de confirmações de leitura da conexão (padrão: off).
      return rpc("get_whatsapp_connection_read_receipts", {
        p_connection_id: connectionId,
      });
    },
    async ingest(connectionId, event) {
      const payload = {
        p_connection_id: connectionId,
        p_external_message_id: event.external_message_id,
        p_direction: event.direction,
        p_message_type: event.message_type,
        p_content: event.content,
        p_customer_phone: event.customer_phone,
        p_customer_name: event.customer_name,
        p_sender_name: event.sender_name,
        p_sent_at: event.sent_at,
        p_chat_jid: event.chat_jid,
        p_chat_type: event.chat_type,
        p_chat_name: event.chat_name,
        p_sender_jid: event.sender_jid,
        p_media_mime_type: event.media_mime_type,
        p_media_filename: event.media_filename,
        p_media_size_bytes: event.media_size_bytes,
      };
      try {
        return await rpc("ingest_baileys_message_v3", {
          ...payload,
          p_source: event.source === "history" ? "history" : "live",
        });
      } catch (error) {
        // A RPC antiga só representa chats individuais. Nunca descarte silenciosamente
        // grupos/listas durante uma janela de rollout de banco.
        if (error.status !== 404) throw error;
        if (event.chat_type && event.chat_type !== "direct") throw error;
        const legacyPayload = { ...payload };
        delete legacyPayload.p_chat_jid;
        delete legacyPayload.p_chat_type;
        delete legacyPayload.p_chat_name;
        delete legacyPayload.p_sender_jid;
        return rpc("ingest_baileys_message_v2", {
          ...legacyPayload,
          p_source: event.source === "history" ? "history" : "live",
        });
      }
    },
    async syncContactNames(connectionId, contacts) {
      if (!Array.isArray(contacts) || contacts.length === 0) return 0;
      const validContacts = contacts
        .filter((contact) =>
          contact &&
          typeof contact.phone_number === "string" &&
          /^\+[1-9]\d{7,14}$/.test(contact.phone_number) &&
          typeof contact.display_name === "string" &&
          contact.display_name.trim().length > 0 &&
          contact.display_name.trim().length <= 120,
        )
        .map((contact) => ({
          phone_number: contact.phone_number,
          display_name: contact.display_name.replace(/\u0000/g, "").trim().slice(0, 120),
        }));
      if (validContacts.length === 0) return 0;
      return rpc("sync_baileys_contact_names", {
        p_connection_id: connectionId,
        p_contacts: validContacts,
      });
    },
    syncCustomerProfile(connectionId, profile) {
      return rpc("sync_baileys_customer_profile", {
        p_connection_id: connectionId,
        p_customer_phone: profile.phone,
        p_customer_name: profile.name ?? null,
        p_avatar_url: profile.avatarUrl ?? null,
      });
    },
    setStatus(connectionId, status) {
      return rpc("set_baileys_connection_status", {
        p_connection_id: connectionId,
        p_status: status,
      });
    },
    listConnections() {
      return rpc("list_baileys_connections", {});
    },
    listDeletingConnectionIds() {
      return rpc("list_whatsapp_connections_pending_deletion", {});
    },
    deleteUnpairedConnection(connectionId, expectedPhone) {
      return rpc("delete_unpaired_whatsapp_connection", {
        p_connection_id: connectionId,
        p_expected_phone: expectedPhone,
      });
    },
    /** Registra a conexão principal como protegida no banco (idempotente). */
    protectPrimaryConnection(connectionId) {
      return rpc("protect_whatsapp_primary_connection", { p_connection_id: connectionId });
    },
    getConnectionPurgeState(connectionId) {
      return rpc("get_whatsapp_connection_purge_state", { p_connection_id: connectionId });
    },
    listConnectionMediaObjects(connectionId, limit = 500) {
      return rpc("list_whatsapp_connection_media_objects", { p_connection_id: connectionId, p_limit: limit });
    },
    purgeConnectionData(connectionId, expectedPhone) {
      return rpc("purge_whatsapp_connection_data", {
        p_connection_id: connectionId,
        p_expected_phone: expectedPhone,
      });
    },
    /**
     * Remoção em lote (API `remove` do Storage) limitada ao prefixo da
     * conexão. Todos os caminhos são validados antes da chamada; um caminho
     * fora do escopo aborta o lote inteiro.
     */
    async deleteConnectionMediaObjects(connectionId, storagePaths) {
      if (!Array.isArray(storagePaths) || storagePaths.length === 0) return 0;
      if (storagePaths.length > 1000) throw new Error("media_batch_too_large");
      for (const path of storagePaths) {
        if (!isConnectionMediaPath(connectionId, path)) throw new Error("media_path_out_of_scope");
      }
      const response = await fetch(`${config.supabaseUrl}/storage/v1/object/whatsapp-media`, {
        method: "DELETE",
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prefixes: storagePaths }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        const error = new Error("media_purge_delete_failed");
        error.code = "media_purge_delete_failed";
        error.status = response.status;
        throw error;
      }
      const removed = await response.json().catch(() => null);
      return Array.isArray(removed) ? removed.length : 0;
    },
    async updateMessageStatus(connectionId, externalMessageId, status) {
      const allowed = {
        sent: ["null", "failed", "sent"],
        delivered: ["null", "failed", "sent", "delivered"],
        read: ["null", "failed", "sent", "delivered", "read"],
        failed: ["null", "failed"],
      };
      const rank = { failed: 0, sent: 3, delivered: 4, read: 5 };
      if (typeof connectionId !== "string" || !UUID_SEGMENT.test(connectionId)
        || typeof externalMessageId !== "string" || externalMessageId.trim().length < 1
        || externalMessageId.length > 200 || !Object.hasOwn(allowed, status)) {
        throw new Error("invalid_message_status_update");
      }

      const makeParams = (includeStatusFilter) => {
        const params = new URLSearchParams({
          origin_connection_id: `eq.${connectionId}`,
          external_message_id: `eq.${externalMessageId}`,
          direction: "eq.outbound",
          select: "id,status",
        });
        if (includeStatusFilter) {
          const filters = allowed[status].map((value) => value === "null" ? "status.is.null" : `status.eq.${value}`);
          params.set("or", `(${filters.join(",")})`);
        } else {
          params.set("limit", "1");
        }
        return params;
      };
      const headers = {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      };
      const request = async (method, params, body = undefined) => {
        let lastError;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
          try {
            const response = await fetch(`${config.supabaseUrl}/rest/v1/messages?${params.toString()}`, {
              method,
              headers,
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
              signal: AbortSignal.timeout(10_000),
            });
            if (!response.ok) {
              const error = new Error(`Supabase message status update failed (${response.status})`);
              error.status = response.status;
              if (isTransient(error) && attempt < MAX_ATTEMPTS) {
                await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
                continue;
              }
              throw error;
            }
            return response.status === 204 ? [] : response.json();
          } catch (error) {
            lastError = error;
            if (!isTransient(error) || attempt >= MAX_ATTEMPTS) throw error;
            await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
          }
        }
        throw lastError ?? new Error("message_status_update_failed");
      };

      const updated = await request("PATCH", makeParams(true), { status });
      if (Array.isArray(updated) && updated.length > 0) return true;

      // Zero rows can mean either "message not persisted yet" or "a newer
      // status already won the race". Distinguish both so the caller can retry
      // the former without ever regressing the latter.
      const existing = await request("GET", makeParams(false));
      if (!Array.isArray(existing) || existing.length === 0) return false;
      const currentStatus = existing[0]?.status ?? null;
      if (currentStatus === null) return false;
      return (rank[currentStatus] ?? -1) >= rank[status];
    },
    claimOutboundMediaRequest(connectionId, requestId, mediaSha256) {
      return rpc("claim_whatsapp_outbound_media_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
        p_media_sha256: mediaSha256,
      });
    },
    completeOutboundMediaRequest(connectionId, requestId, externalMessageId, mediaStored) {
      return rpc("complete_whatsapp_outbound_media_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
        p_external_message_id: externalMessageId,
        p_media_stored: mediaStored === true,
      });
    },
    releaseOutboundMediaRequest(connectionId, requestId) {
      return rpc("release_whatsapp_outbound_media_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
      });
    },
    claimOutboundTextRequest(connectionId, requestId, payloadSha256) {
      return rpc("claim_whatsapp_outbound_text_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
        p_payload_sha256: payloadSha256,
      });
    },
    completeOutboundTextRequest(connectionId, requestId, externalMessageId) {
      return rpc("complete_whatsapp_outbound_text_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
        p_external_message_id: externalMessageId,
      });
    },
    releaseOutboundTextRequest(connectionId, requestId) {
      return rpc("release_whatsapp_outbound_text_request", {
        p_connection_id: connectionId,
        p_request_id: requestId,
      });
    },
    markOutboundRequestUnknown(connectionId, requestId, requestType = "text", reason = "transport_ambiguous") {
      if (requestType !== "text" || typeof reason !== "string" || !/^[a-z0-9_]{1,64}$/.test(reason)) {
        throw new Error("invalid_outbound_unknown_request");
      }
      return rpc("mark_whatsapp_outbound_text_request_unknown", {
        p_connection_id: connectionId,
        p_request_id: requestId,
        p_reason: reason,
      });
    },
    markMessageForwarded(connectionId, chatJid, externalMessageId, forwardedFromMessageId = null) {
      return rpc("mark_baileys_message_forwarded", {
        p_connection_id: connectionId,
        p_chat_jid: chatJid,
        p_external_message_id: externalMessageId,
        p_forwarded_from_message_id: forwardedFromMessageId ?? null,
      });
    },
    markMessageReplied(connectionId, chatJid, externalMessageId, repliedToMessageId = null) {
      return rpc("mark_baileys_message_replied", {
        p_connection_id: connectionId,
        p_chat_jid: chatJid,
        p_external_message_id: externalMessageId,
        p_replied_to_message_id: repliedToMessageId ?? null,
      });
    },
    listOrphanedMedia(limit = 100) {
      return rpc("list_orphaned_whatsapp_media", { p_limit: limit });
    },
    async deleteMediaObject(storagePath) {
      if (typeof storagePath !== "string") return false;
      const parts = storagePath.split("/");
      if (
        parts.length !== 2 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parts[0]) ||
        !/^[A-Za-z0-9_-]{1,96}\.[a-z0-9]{1,8}$/.test(parts[1])
      ) {
        return false;
      }
      const encodedPath = parts.map(encodeURIComponent).join("/");
      const response = await fetch(
        `${config.supabaseUrl}/storage/v1/object/whatsapp-media/${encodedPath}`,
        {
          method: "DELETE",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
          },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok && response.status !== 404) throw new Error("media_orphan_delete_failed");
      return true;
    },
    async uploadMedia(connectionId, externalMessageId, buffer, metadata) {
      if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_MEDIA_BYTES) {
        throw new Error("invalid_media_size");
      }
      const mimeType = String(metadata?.mimeType || "").split(";")[0].trim().toLowerCase();
      const extension = mediaExtension(mimeType);
      if (!extension) {
        throw new Error("unsupported_media_type");
      }
      const objectId = createHash("sha256").update(JSON.stringify([metadata?.chatJid ?? "direct", externalMessageId])).digest("hex");
      const storagePath = `${connectionId}/${objectId}.${extension}`;
      const encodedPath = storagePath.split("/").map(encodeURIComponent).join("/");
      const upload = await fetch(`${config.supabaseUrl}/storage/v1/object/whatsapp-media/${encodedPath}`, {
        method: "POST",
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          "Content-Type": mimeType,
          "Cache-Control": "max-age=3600",
          "x-upsert": "true",
        },
        body: buffer,
        signal: AbortSignal.timeout(30_000),
      });
      if (!upload.ok) {
        throw Object.assign(new Error("media_upload_failed"), {
          code: "media_upload_failed",
          status: upload.status,
        });
      }
      try {
        await rpc("attach_baileys_message_media_v2", {
          p_connection_id: connectionId,
          p_external_message_id: externalMessageId,
          p_chat_jid: metadata?.chatJid ?? null,
          p_storage_path: storagePath,
          p_media_mime_type: mimeType,
          p_media_filename: metadata?.filename ?? null,
          p_media_size_bytes: buffer.length,
          p_media_is_gif: metadata?.isGif === true,
          p_status: "ready",
        });
      } catch (error) {
        // An interrupted attachment RPC may already have committed. Never
        // delete an object possibly referenced by a message. Stable hashes
        // allow replay to upsert and reconcile without duplicate objects.
        throw error;
      }
      return { storagePath };
    },
    setMediaStatus(connectionId, externalMessageId, status, metadata = {}) {
      return rpc("attach_baileys_message_media_v2", {
        p_connection_id: connectionId,
        p_external_message_id: externalMessageId,
        p_chat_jid: metadata?.chatJid ?? null,
        p_storage_path: null,
        p_media_mime_type: metadata.mimeType ?? null,
        p_media_filename: metadata.filename ?? null,
        p_media_size_bytes: metadata.sizeBytes ?? null,
        p_media_is_gif: metadata.isGif === true,
        p_status: status,
      });
    },
  };
}
