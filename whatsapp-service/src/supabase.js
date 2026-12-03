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
    if (status == null) return false;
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
      if (name === "delete_unpaired_whatsapp_connection") {
        const detail = await response.clone().json().catch(() => null);
        const message = typeof detail?.message === "string" ? detail.message : "";
        const knownCodes = [
          "connection_has_conversations",
          "connection_active",
          "phone_confirmation_mismatch",
          "connection_not_found",
        ];
        error.code = knownCodes.find((code) => message.includes(code)) ?? "connection_delete_failed";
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

    // ------------------------------------------------------------------
    // Outbox de envio (migration 0035). Todas as chamadas são idempotentes
    // ou protegidas por compare-and-set no banco: reensaiar transportes
    // instáveis nunca duplica envios nem corrompe a máquina de estados.
    // ------------------------------------------------------------------
    registerOutboxSend(connectionId, registration) {
      return rpc("register_message_outbox", {
        p_idempotency_key: registration.idempotencyKey,
        p_session_id: connectionId,
        p_remote_jid: registration.remoteJid,
        p_payload: registration.payload,
        p_stale_after_seconds: registration.staleAfterSeconds ?? 300,
      });
    },
    advanceOutboxSend(outboxId, expectedStatuses, status, options = {}) {
      return rpc("advance_message_outbox", {
        p_outbox_id: outboxId,
        p_expected_statuses: expectedStatuses,
        p_status: status,
        p_external_message_id: options.externalMessageId ?? null,
        p_last_error: options.lastError ?? null,
        p_next_attempt_after_seconds: options.nextAttemptAfterSeconds ?? null,
        p_payload: options.payload ?? null,
      });
    },
    async claimOutboxSweep(statuses, limit = 50, leaseSeconds = 60) {
      const rows = await rpc("claim_message_outbox", {
        p_statuses: statuses,
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
      });
      return Array.isArray(rows) ? rows : [];
    },
    findOutboundSendEcho(connectionId, remoteJid, windowStart, windowEnd, content = null) {
      return rpc("find_outbound_send_echo", {
        p_session_id: connectionId,
        p_remote_jid: remoteJid,
        p_window_start: windowStart,
        p_window_end: windowEnd,
        p_content: content ?? null,
      });
    },

    // ------------------------------------------------------------------
    // Espelho durável da fila de ingestão (migration 0035). O WAL local é a
    // fonte de verdade dos retries; o banco registra o estado para operação
    // e reidratação pós-restart.
    // ------------------------------------------------------------------
    stageIngestionRetry(entry) {
      return rpc("stage_baileys_ingestion_retry", {
        p_session_id: entry.sessionId,
        p_remote_jid: entry.remoteJid,
        p_external_message_id: entry.externalMessageId,
        p_source: entry.source === "history" ? "history" : "live",
        p_payload: entry.event,
        p_last_error: entry.lastError ?? null,
        p_retry_after_seconds: entry.retryAfterSeconds ?? 30,
      });
    },
    finalizeIngestionRetry(entry) {
      return rpc("finalize_baileys_ingestion_retry", {
        p_session_id: entry.sessionId,
        p_remote_jid: entry.remoteJid,
        p_external_message_id: entry.externalMessageId,
        p_status: entry.status,
        p_discard_reason: entry.discardReason ?? null,
      });
    },
    async listPendingIngestionRetries(limit = 500) {
      const rows = await rpc("list_pending_baileys_ingestion_retries", {
        p_limit: limit,
      });
      return Array.isArray(rows) ? rows : [];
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
    deleteUnpairedConnection(connectionId, expectedPhone) {
      return rpc("delete_unpaired_whatsapp_connection", {
        p_connection_id: connectionId,
        p_expected_phone: expectedPhone,
      });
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
    markMessageForwarded(connectionId, chatJid, externalMessageId, forwardedFromMessageId = null) {
      return rpc("mark_baileys_message_forwarded", {
        p_connection_id: connectionId,
        p_chat_jid: chatJid,
        p_external_message_id: externalMessageId,
        p_forwarded_from_message_id: forwardedFromMessageId ?? null,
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
      const objectId = Buffer.from(`${metadata?.chatJid ?? "direct"}:${externalMessageId}`).toString("base64url").slice(0, 96);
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
        throw new Error(`media_upload_failed_${upload.status}`);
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
        // Não deixa um objeto órfão se a associação ao registro falhar.
        await fetch(`${config.supabaseUrl}/storage/v1/object/whatsapp-media/${encodedPath}`, {
          method: "DELETE",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
          },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => {});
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
