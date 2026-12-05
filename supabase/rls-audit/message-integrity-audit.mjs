import { Client, Pool } from "pg";
import { createHash, randomUUID } from "node:crypto";

const HOST = "127.0.0.1";
const PORT = 55432;
const USER = "user";
const PASSWORD = process.env.PGPASSWORD ?? "audit";
const DB = process.env.CC_AUDIT_DB ?? "cc_audit";
const F = JSON.parse(process.env.FIXTURE);

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${detail ? ` :: ${detail}` : ""}`);
}

async function serviceClient() {
  const c = new Client({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: DB });
  await c.connect();
  await c.query("set role service_role");
  return c;
}

async function authedClient(uid) {
  const c = new Client({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: DB });
  await c.connect();
  await c.query("set role authenticated");
  const claims = JSON.stringify({ sub: uid, uid, role: "authenticated", email: `${uid}@x` });
  await c.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  return c;
}

const superClient = new Client({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: DB });
await superClient.connect();
const svc = await serviceClient();
const authA = await authedClient(F.uidA);
const pool = new Pool({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: DB, max: 12 });

try {
  // 1. Spurious Realtime storm prevention on duplicate ingestion
  const phone1 = "+5547988001122";
  const jid1 = "5547988001122@s.whatsapp.net";
  const sentAt1 = "2026-12-04T12:00:00.000Z";
  const firstRes = (
    await svc.query(
      `select public.ingest_baileys_message_v3(
        $1::uuid, 'ext-p3-dedup-1', 'inbound', 'text', 'Primeira mensagem',
        $2, 'Maria Oliveira', 'Maria Oliveira', $3::timestamptz,
        null, null, null, 'live', $4, 'direct', null, $4
      ) as res`,
      [F.connA, phone1, sentAt1, jid1],
    )
  ).rows[0].res;

  check("0045: primeira ingestão marca deduplicated=false", firstRes.deduplicated === false);

  const beforeSnap = (
    await superClient.query(
      `select
         c.updated_at as conv_updated_at,
         c.xmin::text as conv_xmin,
         c.unread_count,
         cu.xmin::text as cust_xmin,
         m.xmin::text as msg_xmin
       from public.conversations c
       join public.customers cu on cu.id = c.customer_id
       join public.messages m on m.id = $2
       where c.id = $1`,
      [firstRes.conversation_id, firstRes.message_id],
    )
  ).rows[0];

  await new Promise((r) => setTimeout(r, 25));

  const dupRes = (
    await svc.query(
      `select public.ingest_baileys_message_v3(
        $1::uuid, 'ext-p3-dedup-1', 'inbound', 'text', 'Primeira mensagem',
        $2, 'Maria Oliveira', 'Maria Oliveira', $3::timestamptz,
        null, null, null, 'history', $4, 'direct', null, $4
      ) as res`,
      [F.connA, phone1, sentAt1, jid1],
    )
  ).rows[0].res;

  const afterSnap = (
    await superClient.query(
      `select
         c.updated_at as conv_updated_at,
         c.xmin::text as conv_xmin,
         c.unread_count,
         cu.xmin::text as cust_xmin,
         m.xmin::text as msg_xmin
       from public.conversations c
       join public.customers cu on cu.id = c.customer_id
       join public.messages m on m.id = $2
       where c.id = $1`,
      [firstRes.conversation_id, firstRes.message_id],
    )
  ).rows[0];

  check("0045: replay duplicado retorna deduplicated=true e mesmo message_id",
    dupRes.deduplicated === true && dupRes.message_id === firstRes.message_id);
  check("0045: replay duplicado NÃO gera MVCC write em conversations nem altera unread_count",
    afterSnap.conv_xmin === beforeSnap.conv_xmin
      && afterSnap.unread_count === beforeSnap.unread_count);
  check("0045: replay duplicado NÃO gera MVCC write em customers nem messages",
    afterSnap.cust_xmin === beforeSnap.cust_xmin && afterSnap.msg_xmin === beforeSnap.msg_xmin);

  // 2. High-concurrency ingestion for a brand-new direct customer JID (20 concurrent calls)
  const racePhone = "+5547988009988";
  const raceJid = "5547988009988@s.whatsapp.net";
  const concurrentCalls = Array.from({ length: 20 }, (_, idx) => (async () => {
    const c = await pool.connect();
    try {
      await c.query("set role service_role");
      const r = await c.query(
        `select public.ingest_baileys_message_v3(
          $1::uuid, 'ext-p3-race-msg', 'inbound', 'text', 'Concorrência real',
          $2, $3, 'Cliente Concorrente', '2026-12-04T12:05:00.000Z'::timestamptz,
          null, null, null, 'live', $4, 'direct', null, $4
        ) as res`,
        [F.connA, racePhone, idx % 2 === 0 ? "Cliente Concorrente" : racePhone, raceJid],
      );
      return r.rows[0].res;
    } finally {
      c.release();
    }
  })());

  const raceOutcomes = await Promise.all(concurrentCalls);
  const uniqueMsgIds = new Set(raceOutcomes.map((o) => o.message_id));
  const insertedCount = raceOutcomes.filter((o) => o.deduplicated === false).length;
  check("0045: 20 ingestões concorrentes para JID inédito geram 1 único message_id sem 23505",
    uniqueMsgIds.size === 1 && insertedCount === 1);

  // 3. Outbound 'unknown' state + automatic fromMe echo reconciliation
  const reqId = randomUUID();
  const bodyText = "Proposta comercial confirmada #42";
  const contentSha = createHash("sha256").update(bodyText, "utf8").digest("hex");
  const payloadSha = createHash("sha256").update(`${jid1}\0${bodyText}`).digest("hex");

  const claim1 = (
    await svc.query(
      "select public.claim_whatsapp_outbound_text_request($1::uuid, $2::uuid, $3, $4, $5) as res",
      [F.connA, reqId, payloadSha, jid1, contentSha],
    )
  ).rows[0].res;
  check("0045: claim_whatsapp_outbound_text_request (5 args) reivindica envio inédito", claim1.claimed === true);

  const markedUnknown = (
    await svc.query(
      "select public.mark_whatsapp_outbound_request_unknown($1::uuid, $2::uuid, 'text', 'socket_timeout') as res",
      [F.connA, reqId],
    )
  ).rows[0].res;
  check("0045: mark_whatsapp_outbound_request_unknown transita claim para unknown", markedUnknown === true);

  const claimWhileUnknown = (
    await svc.query(
      "select public.claim_whatsapp_outbound_text_request($1::uuid, $2::uuid, $3, $4, $5) as res",
      [F.connA, reqId, payloadSha, jid1, contentSha],
    )
  ).rows[0].res;
  check("0045: retry durante estado unknown bloqueia reenvio duplicado",
    claimWhileUnknown.claimed === false && claimWhileUnknown.status === "unknown");

  // Simulate WhatsApp delivering the authoritative fromMe echo after timeout
  const echoRes = (
    await svc.query(
      `select public.ingest_baileys_message_v3(
        $1::uuid, 'ext-p3-echo-42', 'outbound', 'text', $2,
        $3, null, null, '2026-12-04T12:06:00.000Z'::timestamptz,
        null, null, null, 'live', $4, 'direct', null, null
      ) as res`,
      [F.connA, bodyText, phone1, jid1],
    )
  ).rows[0].res;

  const claimAfterEcho = (
    await svc.query(
      "select public.claim_whatsapp_outbound_text_request($1::uuid, $2::uuid, $3, $4, $5) as res",
      [F.connA, reqId, payloadSha, jid1, contentSha],
    )
  ).rows[0].res;
  check("0045: eco outbound fromMe reconcilia request unknown -> sent automaticamente",
    claimAfterEcho.status === "sent" && claimAfterEcho.messageId === "ext-p3-echo-42");

  // 4. Monotonic delivery status progression & privilege isolation
  const outboundStatusInit = (
    await superClient.query("select status::text as status from public.messages where id = $1", [echoRes.message_id])
  ).rows[0].status;
  check("0045: mensagem outbound nasce com status=sent", outboundStatusInit === "sent");

  const toDelivered = (
    await svc.query(
      "select public.update_baileys_message_status($1::uuid, 'ext-p3-echo-42', 'delivered', $2) as ok",
      [F.connA, jid1],
    )
  ).rows[0].ok;
  const toRead = (
    await svc.query(
      "select public.update_baileys_message_status($1::uuid, 'ext-p3-echo-42', 'read', $2) as ok",
      [F.connA, jid1],
    )
  ).rows[0].ok;
  const downgradeAttempt = (
    await svc.query(
      "select public.update_baileys_message_status($1::uuid, 'ext-p3-echo-42', 'delivered', $2) as ok",
      [F.connA, jid1],
    )
  ).rows[0].ok;
  const crossConnStatusAttempt = (
    await svc.query(
      "select public.update_baileys_message_status($1::uuid, 'ext-p3-echo-42', 'read', $2) as ok",
      [F.connB, jid1],
    )
  ).rows[0].ok;
  const finalStatus = (
    await superClient.query("select status::text as status from public.messages where id = $1", [echoRes.message_id])
  ).rows[0].status;

  check("0045: update_baileys_message_status avança sent -> delivered -> read e bloqueia regressão",
    toDelivered === true && toRead === true && downgradeAttempt === false && finalStatus === "read");
  check("0045: update_baileys_message_status isola conexão de outro tenant", crossConnStatusAttempt === false);

  let authStatusBlocked = false;
  try {
    await authA.query("select public.update_baileys_message_status($1::uuid, 'ext-p3-echo-42', 'read', $2)", [F.connA, jid1]);
  } catch (err) {
    authStatusBlocked = err.code === "42501";
  }
  check("0045: authenticated não executa update_baileys_message_status", authStatusBlocked);

  // 5. Protocol mutations: edit, reaction (add/remove), revoke + forward guard
  const editOk = (
    await svc.query(
      `select public.apply_baileys_message_mutation(
        $1::uuid, $2, 'ext-p3-dedup-1', 'edit', 'Primeira mensagem (corrigida)', null, null, '2026-12-04T12:07:00.000Z'::timestamptz
      ) as ok`,
      [F.connA, jid1],
    )
  ).rows[0].ok;
  const reactAddOk = (
    await svc.query(
      `select public.apply_baileys_message_mutation(
        $1::uuid, $2, 'ext-p3-dedup-1', 'reaction', null, $3, '👍', '2026-12-04T12:07:05.000Z'::timestamptz
      ) as ok`,
      [F.connA, jid1, jid1],
    )
  ).rows[0].ok;

  const afterEditReact = (
    await authA.query("select id, content, edited_at, reactions from public.list_conversation_messages($1::uuid, 20, null, null)", [firstRes.conversation_id])
  ).rows.find((r) => r.id === firstRes.message_id);

  check("0045: list_conversation_messages expõe content editado, edited_at e reactions",
    editOk === true
      && reactAddOk === true
      && afterEditReact?.content === "Primeira mensagem (corrigida)"
      && afterEditReact?.edited_at !== null
      && afterEditReact?.reactions?.[jid1] === "👍");

  const reactRemoveOk = (
    await svc.query(
      `select public.apply_baileys_message_mutation(
        $1::uuid, $2, 'ext-p3-dedup-1', 'reaction', null, $3, '', '2026-12-04T12:07:10.000Z'::timestamptz
      ) as ok`,
      [F.connA, jid1, jid1],
    )
  ).rows[0].ok;
  const revokeOk = (
    await svc.query(
      `select public.apply_baileys_message_mutation(
        $1::uuid, $2, 'ext-p3-dedup-1', 'revoke', null, null, null, '2026-12-04T12:08:00.000Z'::timestamptz
      ) as ok`,
      [F.connA, jid1],
    )
  ).rows[0].ok;

  const afterRevoke = (
    await superClient.query("select content, revoked_at, reactions from public.messages where id = $1", [firstRes.message_id])
  ).rows[0];
  check("0045: remoção de reação e revogação não-destrutiva preservam registro forense",
    reactRemoveOk === true
      && revokeOk === true
      && afterRevoke.revoked_at !== null
      && afterRevoke.content === "Primeira mensagem (corrigida)"
      && Object.keys(afterRevoke.reactions).length === 0);

  let revokedForwardBlocked = false;
  try {
    await authA.query(
      "select public.authorize_message_forward($1::uuid, $2::uuid, $3::uuid)",
      [firstRes.conversation_id, firstRes.message_id, F.convA],
    );
  } catch (err) {
    revokedForwardBlocked = err.code === "22023" && String(err.message).includes("source_message_not_found");
  }
  check("0045: authorize_message_forward recusa mensagem revogada", revokedForwardBlocked);

  // Clean up test conversations/customers created in Org A so subsequent suites see clean fixture state
  await superClient.query("delete from public.whatsapp_outbound_text_requests where request_id = $1::uuid", [reqId]);
  await superClient.query("delete from public.conversations where chat_jid in ($1, $2) and organization_id = $3", [jid1, raceJid, F.orgA]);
  await superClient.query("delete from public.customers where phone_number in ($1, $2) and organization_id = $3", [phone1, racePhone, F.orgA]);

  console.log(`\n=== MESSAGE INTEGRITY & DELIVERY AUDIT: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
} finally {
  await pool.end();
  await authA.end();
  await svc.end();
  await superClient.end();
}
