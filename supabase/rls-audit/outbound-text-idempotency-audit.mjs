// Testa as transições da idempotência de texto em PostgreSQL descartável.
// Nunca conecta ao Supabase nem a banco remoto.
import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE || "null");
assert(F?.connA && F?.connB, "Execute com a fixture local de duas organizações.");
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
const requestId = "a03311c6-34d2-49d0-a2f7-b8cd9b22f632";
const payloadHash = "a".repeat(64);
let passed = 0;

function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`[PASS] ${name}`);
  passed += 1;
}

async function rejects(name, sql, params, expectedCode) {
  await c.query("savepoint expected_failure");
  let failure;
  try { await c.query(sql, params); } catch (error) { failure = error; }
  await c.query("rollback to savepoint expected_failure");
  check(name, failure?.code, expectedCode);
}

await c.connect();
try {
  await c.query("begin");
  await c.query("set local role service_role");

  const claim = (await c.query(
    "select public.claim_whatsapp_outbound_text_request($1,$2,$3) as result",
    [F.connA, requestId, payloadHash],
  )).rows[0].result;
  check("claim inicial cria solicitação pending", [claim.claimed, claim.status], [true, "pending"]);

  const marked = (await c.query(
    "select public.mark_whatsapp_outbound_text_request_unknown($1,$2,$3) as ok",
    [F.connA, requestId, "transport_ambiguous"],
  )).rows[0].ok;
  check("pending transita para unknown", marked, true);

  const unknown = (await c.query(
    "select status, unknown_reason, external_message_id from public.whatsapp_outbound_text_requests where connection_id=$1 and request_id=$2",
    [F.connA, requestId],
  )).rows[0];
  check("unknown não recebe ID externo e preserva motivo", unknown, {
    status: "unknown",
    unknown_reason: "transport_ambiguous",
    external_message_id: null,
  });

  const retry = (await c.query(
    "select public.claim_whatsapp_outbound_text_request($1,$2,$3) as result",
    [F.connA, requestId, payloadHash],
  )).rows[0].result;
  check("retry da mesma chave não reclama envio unknown", [retry.claimed, retry.status], [false, "unknown"]);

  const released = (await c.query(
    "select public.release_whatsapp_outbound_text_request($1,$2) as ok",
    [F.connA, requestId],
  )).rows[0].ok;
  check("release não remove solicitação unknown", released, false);

  const wrongConnection = (await c.query(
    "select public.mark_whatsapp_outbound_text_request_unknown($1,$2,$3) as ok",
    [F.connB, requestId, "transport_ambiguous"],
  )).rows[0].ok;
  check("transição não atravessa conexão/tenant", wrongConnection, false);

  const completed = (await c.query(
    "select public.complete_whatsapp_outbound_text_request($1,$2,$3) as ok",
    [F.connA, requestId, "WA-AUDIT-UNKNOWN-1"],
  )).rows[0].ok;
  check("eco fromMe reconcilia unknown para sent", completed, true);

  const sent = (await c.query(
    "select status, unknown_reason, external_message_id from public.whatsapp_outbound_text_requests where connection_id=$1 and request_id=$2",
    [F.connA, requestId],
  )).rows[0];
  check("sent grava ID externo e limpa motivo unknown", sent, {
    status: "sent",
    unknown_reason: null,
    external_message_id: "WA-AUDIT-UNKNOWN-1",
  });

  const idempotent = (await c.query(
    "select public.complete_whatsapp_outbound_text_request($1,$2,$3) as ok",
    [F.connA, requestId, "WA-AUDIT-UNKNOWN-1"],
  )).rows[0].ok;
  check("conclusão repetida com mesmo ID é idempotente", idempotent, true);

  const conflicting = (await c.query(
    "select public.complete_whatsapp_outbound_text_request($1,$2,$3) as ok",
    [F.connA, requestId, "WA-AUDIT-DIFFERENT"],
  )).rows[0].ok;
  check("conclusão com ID diferente não sobrescreve envio", conflicting, false);

  await c.query("set local role authenticated");
  await rejects(
    "authenticated não pode marcar solicitação unknown",
    "select public.mark_whatsapp_outbound_text_request_unknown($1,$2,$3)",
    [F.connA, requestId, "transport_ambiguous"],
    "42501",
  );

  console.log(`\n=== OUTBOUND TEXT IDEMPOTENCY AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback");
  await c.end();
}
