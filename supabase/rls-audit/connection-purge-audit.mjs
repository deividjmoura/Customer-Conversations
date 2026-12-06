// Auditoria da exclusão definitiva de conexão (migration 0039) em PostgreSQL
// descartável. Tudo roda numa transação revertida no fim: nenhum dado real é
// tocado e o fixture compartilhado continua intacto para os demais scripts.
import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE);
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
let passed = 0;
function check(name, actual, expected) { assert.deepEqual(actual, expected, name); console.log(`[PASS] ${name}`); passed++; }
async function rejected(name, sql, params, message) {
  await c.query("savepoint reject_case");
  let error;
  try { await c.query(sql, params); } catch (e) { error = e; }
  await c.query("rollback to savepoint reject_case");
  check(`reject ${name}`, error?.message, message);
  return error;
}
async function as(role, uid) {
  await c.query("reset role");
  if (role === "service_role") {
    await c.query("set local role service_role");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "service_role" })]);
  } else if (role === "authenticated") {
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ uid, sub: uid, role: "authenticated" })]);
  }
}
const one = async (sql, params) => (await c.query(sql, params)).rows[0];
const count = async (sql, params) => Number((await one(sql, params)).n);

const TARGET_PHONE = "+5547992209877";
const OTHER_PHONE = "+5547988887777";
const PRIMARY_PHONE = "+5547996162721";
// Assinatura nova: somente service_role, com solicitante e principal vindos do servidor.
const REQUEST = "select request_whatsapp_connection_purge($1,$2,$3,$4) r";

await c.connect();
try {
  await c.query("begin");
  await as("superuser");
  await c.query("insert into storage.buckets (id, name) values ('whatsapp-media','whatsapp-media') on conflict (id) do nothing");

  // ---- Cenário: duas conexões da org A compartilhando um cliente ----------
  const insertConnection = "insert into whatsapp_connections (organization_id,seller_id,phone_number,account_type,connection_status,auto_connect) values ($1,$2,$3,'business','connected',true) returning id";
  const target = (await one(insertConnection, [F.orgA, F.sellerA, TARGET_PHONE])).id;
  const other = (await one(insertConnection, [F.orgA, F.sellerA, OTHER_PHONE])).id;
  const primary = (await one(insertConnection, [F.orgA, F.sellerA, PRIMARY_PHONE])).id;
  const shared = (await one("insert into customers (organization_id,name,phone_number) values ($1,'Compartilhado','+5547911112222') returning id", [F.orgA])).id;
  const solo = (await one("insert into customers (organization_id,name,phone_number) values ($1,'Exclusivo','+5547933334444') returning id", [F.orgA])).id;
  const insertConversation = "insert into conversations (organization_id,customer_id,seller_id,whatsapp_connection_id,status) values ($1,$2,$3,$4,'open') returning id";
  const convTS = (await one(insertConversation, [F.orgA, shared, F.sellerA, target])).id;
  const convTX = (await one(insertConversation, [F.orgA, solo, F.sellerA, target])).id;
  const convOS = (await one(insertConversation, [F.orgA, shared, F.sellerA, other])).id;
  const convPS = (await one(insertConversation, [F.orgA, shared, F.sellerA, primary])).id;
  const insertMessage = "insert into messages (organization_id,conversation_id,origin_connection_id,external_message_id,direction,message_type,content,sent_at,source,media_storage_path) values ($1,$2,$3,$4,'inbound',$5,'sintético',now(),'live',$6) returning id";
  const msgT1 = (await one(insertMessage, [F.orgA, convTS, target, "t-1", "image", `${target}/aaa.jpg`])).id;
  await one(insertMessage, [F.orgA, convTS, target, "t-2", "text", null]);
  await one(insertMessage, [F.orgA, convTX, target, "t-3", "audio", `${target}/bbb.ogg`]);
  const msgO1 = (await one(insertMessage, [F.orgA, convOS, other, "o-1", "image", `${other}/ccc.jpg`])).id;
  await one(insertMessage, [F.orgA, convOS, other, "o-2", "text", null]);
  await one(insertMessage, [F.orgA, convPS, primary, "p-1", "text", null]);
  for (const name of [`${target}/aaa.jpg`, `${target}/bbb.ogg`, `${target}/orphan.pdf`, `${other}/ccc.jpg`]) {
    await c.query("insert into storage.objects (bucket_id,name) values ('whatsapp-media',$1)", [name]);
  }
  const sha = "a".repeat(64);
  await c.query("insert into whatsapp_outbound_text_requests (connection_id,request_id,organization_id,payload_sha256) values ($1,gen_random_uuid(),$2,$3),($4,gen_random_uuid(),$2,$3)", [target, F.orgA, sha, other]);
  // Dois aceites de pareamento: um legado sem vínculo e outro desta conexão.
  // A FK deve desvincular o segundo sem apagar nem colidir com o primeiro.
  await c.query(
    "insert into legal_acceptances (user_id,organization_id,document_type,document_version,acceptance_scope,whatsapp_connection_id,metadata) values ($1,$2,'whatsapp_connection_consent','0.2-draft','whatsapp_pairing',null,'{}'::jsonb),($1,$2,'whatsapp_connection_consent','0.2-draft','whatsapp_pairing',$3,'{}'::jsonb)",
    [F.uidA, F.orgA, target],
  );

  // ---- Preflight (leitura): admin da mesma org; cross-org e não-admin recusados
  await as("authenticated", F.uidA);
  const preflight = (await one("select get_whatsapp_connection_purge_preflight($1) r", [target])).r;
  check("preflight conta somente a conexão alvo", [preflight.report.conversations, preflight.report.messages, preflight.report.media_messages, preflight.report.storage_objects].map(Number), [2, 3, 2, 3]);
  check("preflight sem bloqueios", preflight.report.blockers, []);
  check("cliente compartilhado é apenas informado", Number(preflight.report.customers_shared_with_other_connections), 1);
  await as("authenticated", F.uidB);
  await rejected("cross-org preflight", "select get_whatsapp_connection_purge_preflight($1)", [target], "connection_not_found");
  await as("superuser");
  await c.query("update profiles set role='member' where id=$1", [F.uidA]);
  await as("authenticated", F.uidA);
  await rejected("não-admin preflight", "select get_whatsapp_connection_purge_preflight($1)", [target], "admin_required");
  await as("superuser");
  await c.query("update profiles set role='admin' where id=$1", [F.uidA]);

  // ---- Chamada DIRETA pelo usuário autenticado: impossível ----------------
  check("authenticated sem EXECUTE na RPC de solicitação", (await one("select has_function_privilege('authenticated','public.request_whatsapp_connection_purge(uuid,text,uuid,uuid)','execute') ok")).ok, false);
  check("anon sem EXECUTE na RPC de solicitação", (await one("select has_function_privilege('anon','public.request_whatsapp_connection_purge(uuid,text,uuid,uuid)','execute') ok")).ok, false);
  check("service_role com EXECUTE na RPC de solicitação", (await one("select has_function_privilege('service_role','public.request_whatsapp_connection_purge(uuid,text,uuid,uuid)','execute') ok")).ok, true);
  check("assinatura antiga (uuid,text) removida", (await c.query("select 1 from pg_proc where proname='request_whatsapp_connection_purge' and pg_get_function_identity_arguments(oid)='p_connection_id uuid, p_expected_phone text'")).rowCount, 0);
  check("authenticated sem EXECUTE no registro da principal", (await one("select has_function_privilege('authenticated','public.protect_whatsapp_primary_connection(uuid)','execute') ok")).ok, false);
  check("registro de protegidas inacessível a authenticated", (await one("select has_table_privilege('authenticated','private.whatsapp_purge_protected_connections','select,insert,update,delete') ok")).ok, false);
  check("autorizações internas inacessíveis a authenticated", (await one("select has_table_privilege('authenticated','private.whatsapp_purge_authorizations','select,insert,update,delete') ok")).ok, false);
  await as("authenticated", F.uidA);
  await rejected("admin autenticado chamando a RPC diretamente (alvo secundário)", REQUEST, [target, TARGET_PHONE, F.uidA, primary], "permission denied for function request_whatsapp_connection_purge");
  await rejected("admin autenticado chamando a RPC diretamente (principal)", REQUEST, [primary, PRIMARY_PHONE, F.uidA, other], "permission denied for function request_whatsapp_connection_purge");
  await rejected("admin autenticado com a assinatura antiga", "select request_whatsapp_connection_purge($1::uuid,$2::text)", [primary, PRIMARY_PHONE], "function request_whatsapp_connection_purge(uuid, text) does not exist");
  await rejected("admin autenticado registrando protegida", "select protect_whatsapp_primary_connection($1)", [other], "permission denied for function protect_whatsapp_primary_connection");
  await rejected("admin autenticado lendo registro privado", "select * from private.whatsapp_purge_protected_connections", [], "permission denied for table whatsapp_purge_protected_connections");
  await rejected("admin autenticado forjando autorização privada", "insert into private.whatsapp_purge_authorizations values ($1,'request',txid_current())", [primary], "permission denied for table whatsapp_purge_authorizations");
  await c.query("select set_config('app.whatsapp_purge_request',$1,true)", [primary]);
  await rejected("admin autenticado com GUC forjada não altera a conexão", "update whatsapp_connections set deletion_requested_at=now() where id=$1", [primary], "permission denied for table whatsapp_connections");
  await as("anon");
  await c.query("set local role anon");
  await rejected("anon sem execução", REQUEST, [target, TARGET_PHONE, F.uidA, primary], "permission denied for function request_whatsapp_connection_purge");

  // ---- Marca só via RPC; GUC forjada não serve mais ---------------------
  await as("superuser");
  await rejected("marca direta proibida", "update whatsapp_connections set deletion_requested_at=now() where id=$1", [target], "purge_request_required");
  await c.query("select set_config('app.whatsapp_purge_request',$1,true)", [target]);
  await rejected("marca com GUC forjada proibida", "update whatsapp_connections set deletion_requested_at=now() where id=$1", [target], "purge_request_required");
  await c.query("select set_config('app.whatsapp_purge_request','',true)");
  await rejected("insert já marcado proibido", "insert into whatsapp_connections (organization_id,seller_id,phone_number,account_type,deletion_requested_at) values ($1,$2,'+5547900001111','business',now())", [F.orgA, F.sellerA], "purge_request_required");
  await as("service_role");
  await rejected("serviço sem solicitação", "select purge_whatsapp_connection_data($1,$2)", [target, TARGET_PHONE], "connection_not_deleting");
  await rejected("listar mídia sem solicitação", "select * from list_whatsapp_connection_media_objects($1,100)", [target], "connection_not_deleting");
  await as("authenticated", F.uidA);
  await rejected("RPC de serviço negada ao usuário", "select purge_whatsapp_connection_data($1,$2)", [target, TARGET_PHONE], "permission denied for function purge_whatsapp_connection_data");

  // ---- Conexão principal: nunca marcada nem apagada ---------------------
  await as("service_role");
  await rejected("servidor sem principal configurada falha fechado", REQUEST, [target, TARGET_PHONE, F.uidA, null], "primary_connection_unconfigured");
  await rejected("principal informada pelo servidor é recusada", REQUEST, [primary, PRIMARY_PHONE, F.uidA, primary], "primary_connection_protected");
  check("recusa não deixa registro parcial (transação revertida)", (await one("select get_whatsapp_connection_purge_state($1) r", [primary])).r.purge_protected, false);
  await c.query("savepoint registry");
  check("registro da principal pelo serviço (boot)", (await one("select protect_whatsapp_primary_connection($1) r", [primary])).r.protected, true);
  check("registro idempotente", (await one("select protect_whatsapp_primary_connection($1) r", [primary])).r.protected, true);
  check("estado expõe proteção ao serviço", (await one("select get_whatsapp_connection_purge_state($1) r", [primary])).r.purge_protected, true);
  await rejected("principal registrada recusada mesmo com outra principal informada", REQUEST, [primary, PRIMARY_PHONE, F.uidA, other], "primary_connection_protected");
  await rejected("purga da principal recusada", "select purge_whatsapp_connection_data($1,$2)", [primary, PRIMARY_PHONE], "primary_connection_protected");
  await as("authenticated", F.uidA);
  await rejected("preflight da principal recusado", "select get_whatsapp_connection_purge_preflight($1)", [primary], "primary_connection_protected");
  await as("superuser");
  await c.query("insert into private.whatsapp_purge_authorizations values ($1,'request',txid_current()) on conflict (connection_id,purpose) do update set txid=excluded.txid", [primary]);
  await rejected("trigger recusa marcar principal mesmo com autorização interna", "update whatsapp_connections set deletion_requested_at=now() where id=$1", [primary], "primary_connection_protected");
  await c.query("delete from private.whatsapp_purge_authorizations where connection_id=$1", [primary]);
  // Desfaz o registro de boot para provar, adiante, que a própria solicitação também registra a principal.
  await c.query("rollback to savepoint registry");
  await as("superuser");
  check("principal intacta (sem marca, auto_connect)", Object.values(await one("select deletion_requested_at is null clean, auto_connect from whatsapp_connections where id=$1", [primary])), [true, true]);
  await one(insertMessage, [F.orgA, convPS, primary, "p-2", "text", null]);
  check("principal continua recebendo mensagens", await count("select count(*) n from messages where conversation_id=$1", [convPS]), 2);
  await as("service_role");
  check("principal continua na restauração do boot", (await c.query("select 1 from list_baileys_connections() where connection_id=$1", [primary])).rowCount, 1);

  // ---- Revalidação do solicitante dentro do banco (service_role) --------
  await as("service_role");
  await rejected("solicitante de outra organização", REQUEST, [target, TARGET_PHONE, F.uidB, primary], "connection_not_found");
  await rejected("solicitante inexistente", REQUEST, [target, TARGET_PHONE, "33333333-3333-3333-3333-333333333333", primary], "admin_required");
  await as("superuser");
  await c.query("update profiles set role='member' where id=$1", [F.uidA]);
  await as("service_role");
  await rejected("solicitante sem papel admin", REQUEST, [target, TARGET_PHONE, F.uidA, primary], "admin_required");
  await as("superuser");
  await c.query("update profiles set role='admin' where id=$1", [F.uidA]);

  // ---- Confirmação errada não marca nada --------------------------------
  await as("service_role");
  await rejected("telefone de confirmação errado", REQUEST, [target, "+5547900000000", F.uidA, primary], "phone_confirmation_mismatch");
  await rejected("telefone de outra conexão", REQUEST, [target, OTHER_PHONE, F.uidA, primary], "phone_confirmation_mismatch");
  await as("superuser");
  check("nada marcado após recusas", (await one("select deletion_requested_at is null clean from whatsapp_connections where id=$1", [target])).clean, true);

  // ---- service_role, após as validações: marca, desliga e é idempotente -
  await as("service_role");
  const request = (await one(REQUEST, [target, TARGET_PHONE, F.uidA, primary])).r;
  check("solicitação marca deleting", [request.state, request.already_requested], ["deleting", false]);
  const again = (await one(REQUEST, [target, TARGET_PHONE, F.uidA, primary])).r;
  check("solicitação idempotente", again.already_requested, true);
  check("solicitação bem-sucedida registra a principal informada pelo servidor", (await one("select get_whatsapp_connection_purge_state($1) r", [primary])).r.purge_protected, true);
  await rejected("principal registrada pela solicitação recusada depois", REQUEST, [primary, PRIMARY_PHONE, F.uidA, other], "primary_connection_protected");
  await as("superuser");
  check("solicitante registrado é o admin validado", (await one("select deletion_requested_by::text u from whatsapp_connections where id=$1", [target])).u, F.uidA);
  check("autorização interna consumida", await count("select count(*) n from private.whatsapp_purge_authorizations where connection_id=$1", [target]), 0);
  await as("authenticated", F.uidA);
  check("auditoria visível ao admin da org", (await c.query("select connection_id from whatsapp_connection_purges where connection_id=$1", [target])).rowCount, 1);
  await as("authenticated", F.uidB);
  check("auditoria invisível para outra org", (await c.query("select connection_id from whatsapp_connection_purges where connection_id=$1", [target])).rowCount, 0);
  await as("superuser");
  check("auto_connect desligado e desconectado", Object.values(await one("select auto_connect, connection_status::text s from whatsapp_connections where id=$1", [target])), [false, "disconnected"]);

  // ---- Bloqueio de novas ingestões, envios e reativação -----------------
  await rejected("reativação bloqueada", "update whatsapp_connections set auto_connect=true where id=$1", [target], "connection_deleting");
  await rejected("nova mensagem bloqueada", insertMessage, [F.orgA, convTS, target, "t-new", "text", null], "connection_deleting");
  await c.query("select set_config('app.whatsapp_purge_connection',$1,true)", [target]);
  await rejected("GUC forjada não libera escrita na conexão em exclusão", insertMessage, [F.orgA, convTS, target, "t-forged", "text", null], "connection_deleting");
  await c.query("select set_config('app.whatsapp_purge_connection','',true)");
  await rejected("nova conversa bloqueada", insertConversation, [F.orgA, shared, F.sellerA, target], "connection_deleting");
  await rejected("novo pedido de envio bloqueado", "insert into whatsapp_outbound_text_requests (connection_id,request_id,organization_id,payload_sha256) values ($1,gen_random_uuid(),$2,$3)", [target, F.orgA, sha], "connection_deleting");
  await as("service_role");
  check("restauração no boot ignora a conexão", (await c.query("select 1 from list_baileys_connections() where connection_id=$1", [target])).rowCount, 0);
  check("restauração mantém a outra conexão", (await c.query("select 1 from list_baileys_connections() where connection_id=$1", [other])).rowCount, 1);
  await as("authenticated", F.uidA);
  await rejected("envio pela conversa bloqueado", "select send_outbound_message($1)", [convTS], "connection_deleting");
  await as("superuser");
  await one(insertMessage, [F.orgA, convOS, other, "o-3", "text", null]);
  check("outra conexão continua recebendo", await count("select count(*) n from messages where conversation_id=$1", [convOS]), 3);

  // ---- Estado e listagem de mídia com escopo exato -----------------------
  await as("service_role");
  const state = (await one("select get_whatsapp_connection_purge_state($1) r", [target])).r;
  check("estado para o serviço", [state.exists, state.deletion_requested, state.phone_number], [true, true, TARGET_PHONE]);
  const media = (await c.query("select storage_path from list_whatsapp_connection_media_objects($1,100) order by 1", [target])).rows.map((r) => r.storage_path);
  check("listagem só do prefixo da conexão (inclui órfão)", media, [`${target}/aaa.jpg`, `${target}/bbb.ogg`, `${target}/orphan.pdf`]);

  // ---- Banco recusa purgar com objetos ainda no Storage ------------------
  await rejected("Storage não vazio bloqueia o banco", "select purge_whatsapp_connection_data($1,$2)", [target, TARGET_PHONE], "storage_not_empty");
  await rejected("telefone errado no serviço", "select purge_whatsapp_connection_data($1,$2)", [target, OTHER_PHONE], "phone_confirmation_mismatch");
  await as("superuser");
  await c.query("delete from storage.objects where bucket_id='whatsapp-media' and left(name, 37) = $1", [`${target}/`]);

  // ---- Mensagem sem origem atribuível bloqueia (sem inferência) ---------
  await c.query("savepoint unattributed");
  await c.query("alter table messages disable trigger user");
  await c.query("update messages set origin_connection_id=null where id=$1", [msgT1]);
  await c.query("alter table messages enable trigger user");
  await as("service_role");
  const blocked = await rejected("histórico sem origin_connection_id", "select purge_whatsapp_connection_data($1,$2)", [target, TARGET_PHONE], "purge_blocked");
  check("detalhe aponta unattributed_history", JSON.parse(blocked.detail).blockers, ["unattributed_history"]);
  await as("superuser");
  check("nada apagado ao bloquear", await count("select count(*) n from messages m join conversations c on c.id=m.conversation_id where c.whatsapp_connection_id=$1", [target]), 3);
  await c.query("rollback to savepoint unattributed");

  // ---- Purga atômica --------------------------------------------------
  await as("service_role");
  const purge = (await one("select purge_whatsapp_connection_data($1,$2) r", [target, TARGET_PHONE])).r;
  check("contagens removidas", [purge.counts.messages, purge.counts.conversations, purge.counts.outbound_text_requests, purge.counts.connection].map(Number), [3, 2, 1, 1]);
  const retry = (await one("select purge_whatsapp_connection_data($1,$2) r", [target, TARGET_PHONE])).r;
  check("retry após conclusão é idempotente", [retry.deleted, retry.already_deleted], [true, true]);
  const finalState = (await one("select get_whatsapp_connection_purge_state($1) r", [target])).r;
  check("estado final verificado", [finalState.exists, finalState.purge_recorded], [false, true]);
  check("mídia de conexão removida ainda listável para verificação", (await c.query("select 1 from list_whatsapp_connection_media_objects($1,10)", [target])).rowCount, 0);

  await as("superuser");
  check("nenhuma conversa da alvo", await count("select count(*) n from conversations where whatsapp_connection_id=$1", [target]), 0);
  check("nenhuma mensagem da alvo", await count("select count(*) n from messages where origin_connection_id=$1", [target]), 0);
  check("nenhum pedido de envio da alvo", await count("select count(*) n from whatsapp_outbound_text_requests where connection_id=$1", [target]), 0);
  check("conexão removida", await count("select count(*) n from whatsapp_connections where id=$1", [target]), 0);
  check("aceites legais preservados após SET NULL", await count("select count(*) n from legal_acceptances where user_id=$1 and organization_id=$2 and document_type='whatsapp_connection_consent' and whatsapp_connection_id is null", [F.uidA, F.orgA]), 2);
  check("clientes preservados (compartilhado e exclusivo)", await count("select count(*) n from customers where id = any($1::uuid[])", [[shared, solo]]), 2);
  check("outra conexão intacta", await count("select count(*) n from whatsapp_connections where id=$1 and deletion_requested_at is null and auto_connect", [other]), 1);
  check("histórico da outra conexão intacto", await count("select count(*) n from messages where conversation_id=$1", [convOS]), 3);
  check("mídia da outra conexão intacta", await count("select count(*) n from storage.objects where name=$1", [`${other}/ccc.jpg`]), 1);
  check("metadado de mídia da outra conexão intacto", (await one("select media_storage_path p from messages where id=$1", [msgO1])).p, `${other}/ccc.jpg`);
  check("pedido de envio da outra conexão intacto", await count("select count(*) n from whatsapp_outbound_text_requests where connection_id=$1", [other]), 1);
  const audit = await one("select purged_at is not null done, deleted_counts from whatsapp_connection_purges where connection_id=$1", [target]);
  check("auditoria sem telefone/conteúdo", [audit.done, Object.keys(audit.deleted_counts).sort()], [true, ["connection", "conversations", "messages", "outbound_media_requests", "outbound_text_requests"]]);

  // ---- Bloqueio de tenant cruzado (fixture: conversa da org A em connB) --
  await as("authenticated", F.uidB);
  const crossTenant = (await one("select get_whatsapp_connection_purge_preflight($1) r", [F.connB])).r;
  check("conversa de outro tenant bloqueia", crossTenant.report.blockers.includes("cross_tenant_conversations"), true);
  const phoneB = (await one("select phone_number from whatsapp_connections where id=$1", [F.connB])).phone_number;
  await as("service_role");
  await rejected("solicitação bloqueada por tenant cruzado", REQUEST, [F.connB, phoneB, F.uidB, primary], "purge_blocked");

  // ---- A principal sobreviveu a tudo ------------------------------------
  await as("superuser");
  check("principal e seu histórico intactos no fim", [await count("select count(*) n from whatsapp_connections where id=$1 and deletion_requested_at is null", [primary]), await count("select count(*) n from messages where conversation_id=$1", [convPS])], [1, 2]);

  console.log(`\n=== CONNECTION PURGE AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
