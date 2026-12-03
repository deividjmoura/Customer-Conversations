// Auditoria da autorização de destino de envio (migration 0034) e da
// persistência outbound de grupos/listas (ingest_baileys_message_v3 +
// message_outbox). Executa contra o PostgreSQL descartável local:
//
//   FIXTURE="$(node supabase/rls-audit/fixture.mjs)" \
//     node supabase/rls-audit/send-target-audit.mjs
//
// Nenhuma mensagem real é enviada: tudo roda contra a API SQL local.
import { Client } from "pg";

const HOST = "127.0.0.1";
const PORT = 55432;
const USER = "user";
const DB = "cc_audit";

const F = JSON.parse(process.env.FIXTURE);
if (!F?.connA || !F?.connB || !F?.uidA || !F?.uidB) {
  throw new Error("Execute com a fixture local de duas organizações.");
}

const GROUP_JID = "120363000000000001@g.us";
const BROADCAST_JID = "120363000000000002@broadcast";
const MEMBER_UID = "33333333-3333-4333-8333-333333333333";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${detail ? " :: " + detail : ""}`);
}

function authedClient(uid, role = "authenticated") {
  const c = new Client({ host: HOST, port: PORT, user: USER, database: DB });
  return c
    .connect()
    .then(() => c.query("set role authenticated"))
    .then(() => {
      const claims = JSON.stringify({ uid, role, email: `${uid}@x` });
      return c.query("select set_config('request.jwt.claims', $1, false)", [claims]);
    })
    .then(() => c);
}

function ownerClient() {
  const c = new Client({ host: HOST, port: PORT, user: USER, database: DB });
  return c.connect().then(() => c);
}

function serviceClient() {
  const c = new Client({ host: HOST, port: PORT, user: USER, database: DB });
  return c.connect().then(() => c.query("set role service_role")).then(() => c);
}

async function expectRpcError(client, name, sql, params, expectFragment) {
  try {
    await client.query(sql, params);
    check(name, false, "era esperado erro, mas a RPC succeedeu");
  } catch (e) {
    const message = e.message ?? "";
    check(name, message.includes(expectFragment), `erro: ${message.split("\n")[0]}`);
  }
}

async function ingestOutbound(svc, { externalId, chatJid, chatType, chatName = null, content, senderJid = null }) {
  return svc.query(
    `select public.ingest_baileys_message_v3(
      $1, $2, 'outbound', 'text', $3, null, null, null, now(),
      null, null, null, 'live', $4, $5, $6, $7
    ) as result`,
    [F.connA, externalId, content, chatJid, chatType, chatName, senderJid],
  );
}

async function main() {
  // ---------- Fixture extra: membro sem admin + conversas inválidas ----------
  const owner = await ownerClient();
  // Membro sem permissão de admin (org A) para o teste de forbidden.
  await owner.query(
    "insert into auth.users (id, email) values ($1,'member-a@x') on conflict do nothing",
    [MEMBER_UID],
  );
  await owner.query(
    "update profiles set organization_id = $2::uuid, role='member' where id = $1",
    [MEMBER_UID, F.orgA],
  );

  // Conversas inválidas criadas diretamente (a ingestão as recusaria):
  // status@broadcast, grupo com JID de telefone, individual com JID
  // divergente e individual sem cliente.
  const statusConv = (
    await owner.query(
      `insert into conversations (organization_id, seller_id, whatsapp_connection_id, status, chat_jid, chat_type, chat_name)
       values ($1, $2, $3, 'open', 'status@broadcast', 'broadcast', 'Status') returning id`,
      [F.orgA, F.sellerA, F.connA],
    )
  ).rows[0];
  // Clientes auxiliares: a constraint uq_conversations_org_customer_connection
  // impede uma segunda conversa por (cliente, conexão).
  const custBadGroup = (
    await owner.query(
      "insert into customers (organization_id, name, phone_number) values ($1,'Cliente Grupo Incorreto','+554794444444') returning id",
      [F.orgA],
    )
  ).rows[0].id;
  const custMismatch = (
    await owner.query(
      "insert into customers (organization_id, name, phone_number) values ($1,'Cliente JID Divergente','+554795555555') returning id",
      [F.orgA],
    )
  ).rows[0].id;
  const badGroupConv = (
    await owner.query(
      `insert into conversations (organization_id, customer_id, seller_id, whatsapp_connection_id, status, chat_jid, chat_type)
       values ($1, $2, $3, $4, 'open', '554794444444@s.whatsapp.net', 'group') returning id`,
      [F.orgA, custBadGroup, F.sellerA, F.connA],
    )
  ).rows[0];
  const mismatchConv = (
    await owner.query(
      `insert into conversations (organization_id, customer_id, seller_id, whatsapp_connection_id, status, chat_jid, chat_type)
       values ($1, $2, $3, $4, 'open', '999999999999999@s.whatsapp.net', 'direct') returning id`,
      [F.orgA, custMismatch, F.sellerA, F.connA],
    )
  ).rows[0];
  const noCustomerConv = (
    await owner.query(
      `insert into conversations (organization_id, seller_id, whatsapp_connection_id, status, chat_jid, chat_type)
       values ($1, $2, $3, 'open', '5547933333333@s.whatsapp.net', 'direct') returning id`,
      [F.orgA, F.sellerA, F.connA],
    )
  ).rows[0];
  await owner.end();

  // ---------- Conversa de grupo e de lista criadas via ingestão ----------
  const svc = await serviceClient();
  const reader = await ownerClient();
  const groupIngest = await ingestOutbound(svc, {
    externalId: "grp-seed-1",
    chatJid: GROUP_JID,
    chatType: "group",
    chatName: "Equipe Vendas",
    content: "mensagem seed do grupo",
  });
  const groupConvId = groupIngest.rows[0].result.conversation_id;
  const broadcastIngest = await ingestOutbound(svc, {
    externalId: "bcast-seed-1",
    chatJid: BROADCAST_JID,
    chatType: "broadcast",
    chatName: "Clientes VIP",
    content: "mensagem seed da lista",
  });
  const broadcastConvId = broadcastIngest.rows[0].result.conversation_id;

  const adminA = await authedClient(F.uidA);
  const target = async (conversationId) =>
    (await adminA.query("select public.send_outbound_target($1) as result", [conversationId])).rows[0]
      .result;

  // ===== A. Autorização de destino =====
  {
    const direct = await target(F.convA);
    check(
      "A1: destino individual liberado com telefone E.164 e JID canônico",
      direct.chat_type === "direct" &&
        direct.phone === "+554791111111" &&
        direct.target_jid === "554791111111@s.whatsapp.net" &&
        direct.connection_id === F.connA,
      JSON.stringify(direct),
    );

    const group = await target(groupConvId);
    check(
      "A2: destino de grupo liberado com JID @g.us e sem telefone",
      group.chat_type === "group" &&
        group.target_jid === GROUP_JID &&
        group.phone === null &&
        group.connection_id === F.connA &&
        group.chat_name === "Equipe Vendas",
      JSON.stringify(group),
    );

    const broadcast = await target(broadcastConvId);
    check(
      "A3: destino de lista de transmissão liberado com JID @broadcast",
      broadcast.chat_type === "broadcast" &&
        broadcast.target_jid === BROADCAST_JID &&
        broadcast.phone === null &&
        broadcast.connection_id === F.connA,
      JSON.stringify(broadcast),
    );

    await expectRpcError(
      adminA,
      "A4: status@broadcast nunca é destino de lista válido",
      "select public.send_outbound_target($1)",
      [statusConv.id],
      "invalid_outbound_target",
    );
    await expectRpcError(
      adminA,
      "A5: grupo com JID de telefone individual é recusado",
      "select public.send_outbound_target($1)",
      [badGroupConv.id],
      "invalid_outbound_target",
    );
    await expectRpcError(
      adminA,
      "A6: individual com chat_jid divergente do telefone é recusado",
      "select public.send_outbound_target($1)",
      [mismatchConv.id],
      "invalid_outbound_target",
    );
    await expectRpcError(
      adminA,
      "A7: individual sem cliente válido falha fechado (customer_not_found)",
      "select public.send_outbound_target($1)",
      [noCustomerConv.id],
      "customer_not_found",
    );
  }

  // ===== B. Isolamento entre organizações =====
  {
    const adminB = await authedClient(F.uidB);
    await expectRpcError(
      adminB,
      "B1: admin da org B não resolve destino de grupo da org A",
      "select public.send_outbound_target($1)",
      [groupConvId],
      "conversation_not_found",
    );
    await expectRpcError(
      adminB,
      "B2: admin da org B não resolve destino individual da org A",
      "select public.send_outbound_target($1)",
      [F.convA],
      "conversation_not_found",
    );
    await adminB.end();

    await expectRpcError(
      adminA,
      "B3: conversa da org A com conexão da org B falha fechado",
      "select public.send_outbound_target($1)",
      [F.convAWithForeignConnection],
      "conversation_not_found",
    );

    const member = await authedClient(MEMBER_UID);
    await expectRpcError(
      member,
      "B4: usuário sem papel admin não autoriza envio",
      "select public.send_outbound_target($1)",
      [groupConvId],
      "forbidden",
    );
    await member.end();

    const anon = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await anon.connect();
    await anon.query("set role anon");
    await expectRpcError(
      anon,
      "B5: anônimo não autoriza envio",
      "select public.send_outbound_target($1)",
      [groupConvId],
      "permission denied",
    );
    const grantAnon = await anon.query(
      "select has_function_privilege('anon', 'public.send_outbound_target(uuid)', 'EXECUTE') as ok",
    );
    check("B6: sem EXECUTE para anon", grantAnon.rows[0].ok === false);
    const grantAuth = await anon.query(
      "select has_function_privilege('authenticated', 'public.send_outbound_target(uuid)', 'EXECUTE') as ok",
    );
    check("B7: EXECUTE concedido a authenticated", grantAuth.rows[0].ok === true);
    await anon.end();
  }

  // ===== C. Persistência outbound de grupo/lista =====
  {
    // Idempotência: reenvio da MESMA identidade não duplica.
    const dup = await ingestOutbound(svc, {
      externalId: "grp-seed-1",
      chatJid: GROUP_JID,
      chatType: "group",
      chatName: "Equipe Vendas",
      content: "mensagem seed do grupo",
    });
    check(
      "C1: outbound de grupo duplicado é deduplicado (mesma conversa)",
      dup.rows[0].result.deduplicated === true &&
        dup.rows[0].result.conversation_id === groupConvId,
      JSON.stringify(dup.rows[0].result),
    );

    const rows = await reader.query(
      `select m.direction, m.sender_jid, m.sender_name, c.chat_jid, c.chat_type
       from public.messages m join public.conversations c on c.id = m.conversation_id
       where m.conversation_id = $1 and m.external_message_id = 'grp-seed-1'`,
      [groupConvId],
    );
    check(
      "C2: mensagem outbound fica na conversa do grupo (chat_jid @g.us)",
      rows.rowCount === 1 &&
        rows.rows[0].chat_jid === GROUP_JID &&
        rows.rows[0].chat_type === "group" &&
        rows.rows[0].direction === "outbound",
    );
    check(
      "C3: remetente outbound do grupo é a própria conta (sender_jid nulo, sem participante)",
      rows.rows[0]?.sender_jid === null && rows.rows[0]?.sender_name === null,
    );

    const bcastRows = await reader.query(
      `select c.chat_jid, c.chat_type from public.messages m
       join public.conversations c on c.id = m.conversation_id
       where m.conversation_id = $1 and m.external_message_id = 'bcast-seed-1'`,
      [broadcastConvId],
    );
    check(
      "C4: outbound de lista fica na conversa da lista (@broadcast)",
      bcastRows.rowCount === 1 &&
        bcastRows.rows[0].chat_jid === BROADCAST_JID &&
        bcastRows.rows[0].chat_type === "broadcast",
    );

    // O grupo/lista nunca viram conversa individual: nenhum customer foi
    // criado a partir dos JIDs coletivos (só os clientes da fixture).
    const customers = await reader.query(
      `select count(*)::int as n from public.customers
       where organization_id = $1
         and phone_number in ('+120363000000000001', '+120363000000000002')`,
      [F.orgA],
    );
    check(
      "C5: ingestão de grupo/lista não cria clientes fictícios",
      customers.rows[0].n === 0,
      `esperado 0, obtido ${customers.rows[0].n}`,
    );

    await expectRpcError(
      svc,
      "C6: grupo com JID de telefone é recusado pela ingestão",
      `select public.ingest_baileys_message_v3($1,'grp-bad','outbound','text','x',null,null,null,now(),null,null,null,'live',$2,'group',null,null)`,
      [F.connA, "554791111111@s.whatsapp.net"],
      "invalid_message",
    );
  }

  // ===== D. Outbox com destinos de grupo/lista =====
  {
    const registered = await svc.query(
      `select public.register_message_outbox($1, $2, $3, $4::jsonb, 300) as result`,
      [
        "audit-group-key-1",
        F.connA,
        GROUP_JID,
        JSON.stringify({ requestedAt: new Date().toISOString(), jid: GROUP_JID, chatType: "group", text: "olá grupo" }),
      ],
    );
    check(
      "D1: outbox registra intenção de envio para JID de grupo",
      registered.rows[0].result.status === "pending",
      JSON.stringify(registered.rows[0].result),
    );
    const outboxId = registered.rows[0].result.outbox_id;

    await svc.query(
      `select public.advance_message_outbox($1, array['pending'], 'sent', $2, null, null, $3::jsonb)`,
      [outboxId, "grp-out-echo-1", JSON.stringify({ event: { external_message_id: "grp-out-echo-1", direction: "outbound", message_type: "text", content: "olá grupo", chat_jid: GROUP_JID, chat_type: "group", customer_phone: null, sender_jid: null, sent_at: new Date().toISOString(), source: "live" } })],
    );

    // O eco do envio chega ao banco (upsert outbound do próprio disparo);
    // só então o reconciliador pode confirmar o outbox pelo eco.
    await svc.query(
      `select public.ingest_baileys_message_v3($1,'grp-out-echo-1','outbound','text','olá grupo',null,null,null,now(),null,null,null,'live',$2,'group',null,null)`,
      [F.connA, GROUP_JID],
    );
    const echo = await svc.query(
      `select public.find_outbound_send_echo($1, $2, now() - interval '10 minutes', now(), 'olá grupo') as found`,
      [F.connA, GROUP_JID],
    );
    check(
      "D2: eco outbound do grupo é encontrado antes de completar o outbox",
      echo.rows[0].found === true,
    );

    await svc.query(`select public.advance_message_outbox($1, array['sent'], 'completed')`, [outboxId]);
    const final = await reader.query(
      "select status from public.message_outbox where id = $1",
      [outboxId],
    );
    check("D3: outbox do grupo completa o ciclo enviado→persistido", final.rows[0].status === "completed");

    // Chave idêntica reutilizada nunca reenvia.
    const again = await svc.query(
      `select public.register_message_outbox($1, $2, $3, $4::jsonb, 300) as result`,
      [
        "audit-group-key-1",
        F.connA,
        GROUP_JID,
        JSON.stringify({ requestedAt: new Date().toISOString(), jid: GROUP_JID, chatType: "group", text: "olá grupo" }),
      ],
    );
    check(
      "D4: mesma chave de idempotência não reenvia envio de grupo concluído",
      again.rows[0].result.reactivated === false && again.rows[0].result.status === "completed",
      JSON.stringify(again.rows[0].result),
    );

    await expectRpcError(
      svc,
      "D5: outbox recusa JID que não é individual/grupo/lista (status@broadcast)",
      `select public.register_message_outbox($1, $2, $3, $4::jsonb, 300)`,
      ["audit-bad-jid", F.connA, "status@broadcast", JSON.stringify({ text: "x" })],
      "invalid_outbox_registration",
    );
  }

  await svc.end();
  await reader.end();
  await adminA.end();

  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n=== SEND-TARGET AUDIT: ${results.length - failed.length} passed, ${failed.length} failed, ${results.length} total ===`,
  );
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});