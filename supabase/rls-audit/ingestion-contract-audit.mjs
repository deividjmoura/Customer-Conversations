// End-to-end normalizer -> real RPC payload -> PostgreSQL (disposable only).
import assert from "node:assert/strict";
import { Client } from "pg";
import { normalizeBaileysMessage } from "../../whatsapp-service/src/normalize.js";
import { createSupabaseRpc } from "../../whatsapp-service/src/supabase.js";
import { persistenceDiagnostic } from "../../whatsapp-service/src/ingestion-diagnostics.js";

const F = JSON.parse(process.env.FIXTURE || "null");
assert(F?.connA && F?.connB);
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
const originalFetch = globalThis.fetch;
let passed = 0;
const checks = [];
function check(name, result) { assert(result, name); console.log(`[PASS] ${name}`); passed += 1; }
const names = ["p_connection_id", "p_external_message_id", "p_direction", "p_message_type", "p_content", "p_customer_phone", "p_customer_name", "p_sender_name", "p_sent_at", "p_media_mime_type", "p_media_filename", "p_media_size_bytes", "p_source", "p_chat_jid", "p_chat_type", "p_chat_name", "p_sender_jid"];
await c.connect();
try {
  await c.query("begin");
  await c.query("set local role service_role");
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(init.body);
    try {
      const result = await c.query(`select public.ingest_baileys_message_v3(${names.map((_, i) => `$${i + 1}`).join(",")}) as result`, names.map((name) => payload[name] ?? null));
      return new Response(JSON.stringify(result.rows[0].result));
    } catch (error) {
      return new Response(JSON.stringify({ code: error.code, message: error.message, details: error.detail }), { status: 400 });
    }
  };
  const rpc = createSupabaseRpc({ supabaseUrl: "https://synthetic.invalid", serviceRoleKey: "synthetic" });
  const base = { key: { id: "rpc-regression", remoteJid: "5511988887777@s.whatsapp.net", fromMe: false }, messageTimestamp: 1796256000, message: { conversation: "synthetic fixture only" } };
  const valid = { ...normalizeBaileysMessage(base), source: "live" };
  // Exact old expression. For a plain PN it appends the server twice.
  const oldJid = base.key.remoteJid.split(":")[0] + "@s.whatsapp.net";
  await c.query("savepoint malformed_jid");
  let rejected;
  try { await rpc.ingest(F.connA, { ...valid, chat_jid: oldJid }); } catch (error) { rejected = error; }
  await c.query("rollback to savepoint malformed_jid");
  check("bug original reproduz invalid_message/22023 no PostgreSQL", rejected?.sqlstate === "22023" && rejected?.code === "invalid_message");
  check("0034 identifica precisamente invalid_chat_jid sem valores pessoais", rejected.reason === "invalid_chat_jid" && !JSON.stringify(rejected).includes("5511"));

  for (const [index, key] of [
    { remoteJid: "5511988887777@s.whatsapp.net", fromMe: false },
    { remoteJid: "5511988887777:12@s.whatsapp.net", fromMe: true },
    { remoteJid: "123456@lid", remoteJidAlt: "5511988887777:9@s.whatsapp.net", fromMe: false },
    { remoteJid: "120363999999999903@g.us", participant: "123456@lid", participantAlt: "5511988887777:3@s.whatsapp.net" },
    { remoteJid: "1700000000011@broadcast", participant: "5511988887777@s.whatsapp.net" },
  ].entries()) {
    const event = { ...normalizeBaileysMessage({ ...base, key: { ...base.key, ...key, id: `contract-${index}` } }), source: index % 2 ? "history" : "live" };
    const result = await rpc.ingest(F.connA, event);
    check(`normalizador + payload RPC real aceitam caso ${index} (${event.chat_type}/${event.direction}/${event.source})`, Boolean(result.message_id));
    const duplicate = await rpc.ingest(F.connA, event);
    check(`reprocessamento mantém ID original no caso ${index}`, duplicate.message_id === result.message_id && duplicate.deduplicated === true);
    checks.push({ event, result });
  }
  const cross = await rpc.ingest(F.connB, checks[0].event);
  check("mesmo ID/JID em outra conexão/organização não colide", cross.message_id !== checks[0].result.message_id && cross.conversation_id !== checks[0].result.conversation_id);
  await c.query("reset role");
  const columns = (await c.query("select organization_id, sender_jid, direction, source from public.messages where id=$1", [checks[1].result.message_id])).rows[0];
  check("mensagem de dispositivo vinculado persiste como outbound/history na organização correta", columns.organization_id === F.orgA && columns.direction === "outbound" && columns.source === "history");

  for (const [field, value, reason] of [
    ["p_external_message_id", "", "invalid_external_message_id"], ["p_direction", null, "invalid_direction"],
    ["p_message_type", "unknown", "invalid_message_type"], ["p_sent_at", null, "invalid_sent_at"],
    ["p_source", "unknown", "invalid_source"], ["p_chat_type", null, "invalid_chat_type"],
    ["p_customer_phone", "+001", "invalid_customer_phone"],
  ]) {
    const payload = Object.fromEntries(names.map((name) => [name, valid[name.slice(2)] ?? null]));
    payload.p_connection_id = F.connA;
    payload[field] = value;
    await c.query("set local role service_role");
    await c.query("savepoint expected_validation");
    let error;
    try { await c.query(`select public.ingest_baileys_message_v3(${names.map((_, i) => `$${i + 1}`).join(",")})`, names.map((name) => payload[name])); } catch (caught) { error = caught; }
    await c.query("rollback to savepoint expected_validation");
    check(`validação específica ${reason} preserva SQLSTATE`, error?.code === "22023" && JSON.parse(error.detail).reason === reason);
  }
  const diagnostic = persistenceDiagnostic(F.connA, { ...valid, chat_jid: oldJid }, { status: 400, sqlstate: "22023", code: "invalid_message" }, "outbound");
  check("diagnóstico em 0031 identifica contrato inválido sem depender de migration nova", diagnostic.reason === "invalid_chat_jid" && !JSON.stringify(diagnostic).includes("5511"));
  console.log(`\n=== INGESTION CONTRACT AUDIT: ${passed} passed ===`);
} finally {
  globalThis.fetch = originalFetch;
  await c.query("rollback");
  await c.end();
}
