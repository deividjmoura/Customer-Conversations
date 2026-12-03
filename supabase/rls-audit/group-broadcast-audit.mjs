// Apenas PostgreSQL descartável local, igual ao audit principal. Todas as
// alterações são revertidas. Não aceita URL/host externos por ambiente.
import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE || "null");
assert(F?.connA && F?.connB && F?.uidA, "Execute com a fixture local de duas organizações.");
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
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
const INGEST = "select public.ingest_baileys_message_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as result";
const GROUP = "120363999999999901@g.us";
const LIST = "1700000000000@broadcast";
function args(connection, jid, type, overrides = {}) {
  const options = { external: "audit-shared-external", direction: "inbound", source: "live", messageType: "image", ...overrides };
  return [connection, options.external, options.direction, options.messageType, "Conteúdo sintético",
    null, null, "Participante sintético", "2026-12-03T00:00:00Z", "image/png", "teste.png", 100,
    options.source, jid, type, "Chat sintético", "554790000099@s.whatsapp.net"];
}
const ATTACH = "select public.attach_baileys_message_media_v2($1,$2,$3,'image/png','teste.png',100,false,'ready',$4) as attached";

await c.connect();
try {
  await c.query("begin");
  await c.query("set local role service_role");
  const a = (await c.query(INGEST, args(F.connA, GROUP, "group"))).rows[0].result;
  const b = (await c.query(INGEST, args(F.connB, GROUP, "group"))).rows[0].result;
  const list = (await c.query(INGEST, args(F.connA, LIST, "broadcast"))).rows[0].result;
  check("mesmo JID/ext-id em tenants diferentes não colide", a.conversation_id !== b.conversation_id && a.message_id !== b.message_id, true);
  check("grupo e lista com mesmo ext-id não colidem", a.message_id !== list.message_id && a.conversation_id !== list.conversation_id, true);

  const dup = (await c.query(INGEST, args(F.connA, GROUP, "group"))).rows[0].result;
  check("repetição live preserva identidade da mensagem", [dup.message_id, dup.deduplicated], [a.message_id, true]);
  await c.query(INGEST, args(F.connA, GROUP, "group", { external: "audit-history", source: "history" }));
  await c.query(INGEST, args(F.connA, GROUP, "group", { external: "audit-own-device", direction: "outbound" }));
  const path = `${F.connA}/group-test.png`;
  await c.query(ATTACH, [F.connA, "audit-shared-external", path, GROUP]);

  await rejects("status não é aceito como lista", INGEST, args(F.connA, "status@broadcast", "broadcast"), "22023");
  await rejects("tipo de chat incompatível com JID é rejeitado", INGEST, args(F.connA, GROUP, "broadcast"), "22023");
  await rejects("associação de mídia não encontra JID alheio", ATTACH, [F.connA, "audit-shared-external", path, "120363999999999902@g.us"], "P0002");
  await rejects("objeto de outra conexão não pode ser associado", ATTACH, [F.connA, "audit-shared-external", `${F.connB}/foreign.png`, GROUP], "22023");

  await c.query("reset role");
  const rows = (await c.query(
    "select id, organization_id, customer_id, chat_type, unread_count from public.conversations where id = any($1::uuid[]) order by id",
    [[a.conversation_id, b.conversation_id, list.conversation_id]],
  )).rows;
  check("chats coletivos não inventam customer/telefone", rows.every((row) => row.customer_id === null), true);
  check("broadcast conserva seu tipo", rows.find((row) => row.id === list.conversation_id).chat_type, "broadcast");
  check("deduplicação, history e outbound não incrementam não lidas", rows.find((row) => row.id === a.conversation_id).unread_count, 1);
  check("cada grupo usa organização de sua conexão", [rows.find((row) => row.id === a.conversation_id).organization_id, rows.find((row) => row.id === b.conversation_id).organization_id], [F.orgA, F.orgB]);
  const media = (await c.query("select id, media_storage_path, sender_jid from public.messages where id = any($1::uuid[])", [[a.message_id, b.message_id, list.message_id]])).rows;
  check("mídia v2 atualiza somente grupo selecionado", media.find((row) => row.id === a.message_id).media_storage_path, path);
  check("mídia v2 não contamina outro tenant nem lista com mesmo ext-id", media.filter((row) => row.id !== a.message_id).every((row) => row.media_storage_path === null), true);
  check("participante fica separado da identidade do chat", media.every((row) => row.sender_jid === "554790000099@s.whatsapp.net"), true);

  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ uid: F.uidA, role: "authenticated" })]);
  const visible = (await c.query("select id from public.conversation_summaries where id = any($1::uuid[])", [[a.conversation_id, b.conversation_id, list.conversation_id]])).rows.map((row) => row.id).sort();
  check("inbox security_invoker mostra só grupos/listas da organização autenticada", visible, [a.conversation_id, list.conversation_id].sort());
  const visibleMessages = (await c.query("select id from public.messages where id = any($1::uuid[])", [[a.message_id, b.message_id, list.message_id]])).rows.map((row) => row.id).sort();
  check("RLS também isola anexos/mensagens coletivas", visibleMessages, [a.message_id, list.message_id].sort());
  await rejects("authenticated não ingere chats arbitrários", INGEST, args(F.connA, GROUP, "group"), "42501");
  await rejects("authenticated não associa mídia privilegiada", ATTACH, [F.connA, "audit-shared-external", path, GROUP], "42501");

  console.log(`\n=== GROUP/BROADCAST AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback");
  await c.end();
}
