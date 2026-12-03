import assert from "node:assert/strict";
import { Client } from "pg";
import { readFile } from "node:fs/promises";
const F = JSON.parse(process.env.FIXTURE);
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
let passed = 0;
function check(name, actual, expected) { assert.deepEqual(actual, expected, name); console.log(`[PASS] ${name}`); passed++; }
async function rejected(sql, params, code) {
  await c.query("savepoint reject_case");
  let error;
  try { await c.query(sql, params); } catch (e) { error = e; }
  await c.query("rollback to savepoint reject_case");
  check(`reject ${sql.slice(0, 65)}`, error?.code, code);
}
const ingest = `select public.ingest_baileys_message_v3($1,$2,'inbound','text','synthetic', $3,'Contact','Sender',now(),null,null,null,$4,$5,$6,'Shared group',null) r`;
await c.connect();
try {
  await c.query("begin");
  const conn2 = (await c.query(`insert into whatsapp_connections (organization_id,seller_id,phone_number,account_type,connection_status)
    values ($1,$2,'+5511999998877','business','connected') returning id`, [F.orgA, F.sellerA])).rows[0].id;
  await c.query("set local role service_role");
  for (const [jid, type, phone] of [["120363999988877@g.us", "group", null], ["5511988887766@s.whatsapp.net", "direct", "+5511988887766"]]) {
    const a = (await c.query(ingest, [F.connA, `shared-${type}`, phone, "live", jid, type])).rows[0].r;
    const b = (await c.query(ingest, [conn2, `shared-${type}`, phone, "live", jid, type])).rows[0].r;
    assert.notEqual(a.conversation_id, b.conversation_id);
    assert.notEqual(a.message_id, b.message_id);
    for (const conn of [F.connA, conn2]) {
      const retry = (await c.query(ingest, [conn, `shared-${type}`, phone, "history", jid, type])).rows[0].r;
      check(`${type} replay history/live same message ${conn}`, retry.message_id, conn === F.connA ? a.message_id : b.message_id);
      check(`${type} dedup`, retry.deduplicated, true);
    }
    await c.query("reset role");
    check(`${type} explicit message origin`, (await c.query("select origin_connection_id from messages where id=$1", [a.message_id])).rows[0].origin_connection_id, F.connA);
    check(`${type} unread independent`, (await c.query("select unread_count from conversations where id=any($1::uuid[]) order by id", [[a.conversation_id,b.conversation_id]])).rows.map((r) => r.unread_count), [1,1]);
    await rejected("insert into messages (organization_id,conversation_id,origin_connection_id,external_message_id,direction,message_type,sent_at) values ($1,$2,$3,'wrong-origin','inbound','text',now())", [F.orgA,a.conversation_id,conn2], "23514");
    await rejected("insert into messages (organization_id,conversation_id,external_message_id,direction,message_type,sent_at) values ($1,$2,'wrong-tenant','inbound','text',now())", [F.orgB,a.conversation_id], "23514");
    await rejected("update messages set conversation_id=$1 where id=$2", [b.conversation_id, a.message_id], "23514");
    await rejected("update conversations set whatsapp_connection_id=$1 where id=$2", [conn2, a.conversation_id], "23514");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ uid: F.uidA, role: "authenticated" })]);
    check(`${type} view scoped by ID`, (await c.query("select id from conversation_summaries where whatsapp_connection_id=$1 and id=any($2::uuid[])", [F.connA,[a.conversation_id,b.conversation_id]])).rows.map((r) => r.id), [a.conversation_id]);
    await rejected("select set_conversation_archived($1,$2,true)", [a.conversation_id,conn2], "P0002");
    const before = (await c.query("select count(*)::int n from messages where conversation_id=$1", [a.conversation_id])).rows[0].n;
    const archived = (await c.query("select set_conversation_archived($1,$2,true) r", [a.conversation_id,F.connA])).rows[0].r.archived_at;
    check(`${type} archive idempotent`, (await c.query("select set_conversation_archived($1,$2,true) r", [a.conversation_id,F.connA])).rows[0].r.archived_at, archived);
    check(`${type} archive reload view`, (await c.query("select id from conversation_summaries where id=$1 and archived_at is null", [a.conversation_id])).rowCount, 0);
    check(`${type} other connection not archived`, (await c.query("select archived_at from conversations where id=$1", [b.conversation_id])).rows[0].archived_at, null);
    await c.query("select set_conversation_archived($1,$2,false)", [a.conversation_id,F.connA]);
    check(`${type} restored`, (await c.query("select archived_at from conversation_summaries where id=$1", [a.conversation_id])).rows[0].archived_at, null);
    check(`${type} no messages lost`, (await c.query("select count(*)::int n from messages where conversation_id=$1", [a.conversation_id])).rows[0].n, before);
    await c.query("set local role service_role");
  }
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ uid: F.uidB, role: "authenticated" })]);
  await rejected("select set_conversation_archived($1,$2,true)", [F.convA,F.connA], "P0002");
  await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ uid: F.uidA, role: "authenticated" })]);
  const phone = (await c.query("select phone_number from whatsapp_connections where id=$1", [F.connA])).rows[0].phone_number;
  await c.query("select disconnect_whatsapp_connection($1)", [F.connA]);
  const reconnect = (await c.query("select ensure_whatsapp_connection($1,'business') r", [phone])).rows[0].r;
  check("reconnect preserves connection UUID", reconnect.connection_id, F.connA);
  check("reconnect creates no new connection", reconnect.created, false);
  await rejected("update conversations set whatsapp_connection_id=$1 where id=$2", [conn2,F.convA], "42501");
  await c.query("reset role");
  check("security_invoker remains true", (await c.query("select reloptions from pg_class where oid='public.conversation_summaries'::regclass")).rows[0].reloptions.includes("security_invoker=true"), true);
  check("anon cannot read view", (await c.query("select has_table_privilege('anon','public.conversation_summaries','select') ok")).rows[0].ok, false);
  // Audit SQL is SELECT-only and runs against synthetic fixture including a deliberate legacy tenant mismatch.
  await c.query("commit");
  const auditResults = await c.query(await readFile("supabase/rls-audit/history-origin-report.sql", "utf8"));
  const report = auditResults.find((result) => result.rows?.[0]?.history_origin_report)?.rows[0].history_origin_report;
  assert(report.confirmed.length >= 1);
  assert(report.inconclusive.legacy_message_count >= 2);
  console.log(`\n=== CONNECTION INBOX AUDIT: ${passed} passed; origin report exercised ===`);
} finally { await c.query("rollback"); await c.end(); }
