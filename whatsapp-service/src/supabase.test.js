import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRpc } from "./supabase.js";

test("lists WhatsApp connections through the service-only inventory RPC", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify([
      { id: "connection-a", phone_number: "+5547996162721", account_type: "business", connection_status: "connected" },
      { id: "connection-b", phone_number: "+5547996162722", account_type: "personal", connection_status: "pending" },
    ]), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const rpc = createSupabaseRpc({
      supabaseUrl: "https://example.supabase.co",
      serviceRoleKey: "server-only-test-secret",
      connectionId: "legacy-connection",
    });
    const rows = await rpc.listConnections();

    assert.equal(rows.length, 2);
    assert.equal(rows[0].id, "connection-a");
    assert.equal(calls[0].url, "https://example.supabase.co/rest/v1/rpc/list_baileys_connections");
    assert.equal(calls[0].options.headers.Authorization, "Bearer server-only-test-secret");
    assert.equal(calls[0].options.body, "{}");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scopes message ingestion and status updates to the supplied connection", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const rpc = createSupabaseRpc({
      supabaseUrl: "https://example.supabase.co",
      serviceRoleKey: "server-only-test-secret",
      connectionId: "legacy-connection",
    });

    await rpc.ingest({
      external_message_id: "msg-1",
      direction: "inbound",
      message_type: "text",
      content: "hello",
      customer_phone: "+5547996162722",
      customer_name: null,
      sender_name: null,
      sent_at: "2026-12-02T00:00:00.000Z",
      media_mime_type: null,
      media_filename: null,
      media_size_bytes: null,
    }, "connection-b");
    await rpc.setStatus("connected", "connection-b");

    assert.equal(JSON.parse(calls[0].options.body).p_connection_id, "connection-b");
    assert.equal(JSON.parse(calls[1].options.body).p_connection_id, "connection-b");
    assert.equal(JSON.parse(calls[1].options.body).p_status, "connected");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
