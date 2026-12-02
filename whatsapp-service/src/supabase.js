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
      throw new Error(`Supabase RPC ${name} failed (${response.status})`);
    }
    return response.status === 204 ? null : response.json();
  }

  const resolveConnectionId = (connectionId) => connectionId || config.connectionId;

  return {
    listConnections() {
      return rpc("list_baileys_connections", {});
    },
    getConfiguredPhone(connectionId) {
      return rpc("get_baileys_connection_identity", {
        p_connection_id: resolveConnectionId(connectionId),
      });
    },
    ingest(event, connectionId) {
      return rpc("ingest_baileys_message", {
        p_connection_id: resolveConnectionId(connectionId),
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
      });
    },
    setStatus(status, connectionId) {
      return rpc("set_baileys_connection_status", {
        p_connection_id: resolveConnectionId(connectionId),
        p_status: status,
      });
    },
  };
}
