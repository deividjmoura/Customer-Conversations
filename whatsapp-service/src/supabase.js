// Acesso restrito ao Supabase com a service role do serviço Railway.
// Todas as operações recebem o connection ID explicitamente: o serviço pode
// atender várias conexões e nenhuma chamada pode herdar o ID de outra sessão.

export function createSupabaseRpc(config) {
  async function rpc(name, payload) {
    const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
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
        p_media_mime_type: event.media_mime_type,
        p_media_filename: event.media_filename,
        p_media_size_bytes: event.media_size_bytes,
      };
      try {
        return await rpc("ingest_baileys_message_v2", {
          ...payload,
          p_source: event.source === "history" ? "history" : "live",
        });
      } catch (error) {
        // Compatibilidade de rollout: se a migration 0021 ainda não foi
        // aplicada, a RPC v2 não existe (404). Usar a v1 evita PERDER
        // mensagens durante a janela entre deploy do serviço e do banco.
        if (error.status !== 404) throw error;
        return rpc("ingest_baileys_message", payload);
      }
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
  };
}
