// Auditoria da camada de confiabilidade (migrations 0032/0033) em um
// PostgreSQL descartável local, no mesmo padrão dos demais audits: uma única
// conexão troca de role entre owner (leituras diretas — service_role não tem
// grant direto nas tabelas, por convenção do repositório), service_role
// (todas as RPCs) e authenticated (fronteira de segurança). Nada aceita host
// externo por ambiente.
//
// Cobre: máquina de estados do outbox (inclusive a proibição de
// ambiguous -> pending, que impede reenvio automático), reativação apenas de
// falhas definitivas, claim com lease, eco outbound para resolver estados
// ambíguos, idempotência estrita da ingestion_queue e as regras de resolução
// de identidade do cliente (nome manual intocável, nome WhatsApp atualiza,
// avatar nunca vira NULL, precedência da view).
import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE || "null");
assert(F?.connA && F?.connB && F?.uidA, "Execute com a fixture local de duas organizações.");

const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: "cc_audit" });
let passed = 0;
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`[PASS] ${name}`);
  passed += 1;
}
async function expectError(name, sql, params, expectedCode) {
  let failure;
  try { await c.query(sql, params); } catch (error) { failure = error; }
  check(name, failure?.code, expectedCode);
}
async function asService() { await c.query("set role service_role"); }
async function asOwner() { await c.query("reset role"); }

const REGISTER =
  "select public.register_message_outbox($1, $2, $3, $4::jsonb, $5) as result";
const ADVANCE =
  "select public.advance_message_outbox($1, $2::text[], $3, $4, $5, $6) as result";
const CLAIM =
  "select public.claim_message_outbox($1::text[], $2, $3) as row";
const ECHO =
  "select public.find_outbound_send_echo($1, $2, $3, $4, $5) as found";
const STAGE =
  "select public.stage_baileys_ingestion_retry($1, $2, $3, $4, $5::jsonb, $6, $7) as result";
const FINALIZE =
  "select public.finalize_baileys_ingestion_retry($1, $2, $3, $4, $5) as result";
const PROFILE =
  "select public.sync_baileys_customer_profile($1, $2, $3, $4) as updated";
const INGEST =
  "select public.ingest_baileys_message_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as result";

const PHONE = "+5547998877665";
const JID = "5547998877665@s.whatsapp.net";
const KEY = "audit-outbox-key-1";

await c.connect();

// Limpeza determinística de artefatos de execuções anteriores (as FKs com
// cascade removem conversas/mensagens dos clientes de teste).
await c.query("delete from public.message_outbox where idempotency_key like 'audit-outbox-key%'");
await c.query("delete from public.ingestion_queue where external_message_id like 'audit-%'");
await c.query("delete from public.customers where phone_number in ('+5547998877665', '+5547998877664', '+5547998877663')");
await c.query(
  "delete from public.conversations where chat_jid in ('5547998877665@s.whatsapp.net', '5547998877664@s.whatsapp.net', '5547998877663@s.whatsapp.net')",
);
// Fixture: cliente com rótulo manual (service_role não escreve em customers
// diretamente — por convenção do repositório apenas via RPC).
await c.query(
  "insert into public.customers (organization_id, name, phone_number, name_source) values ($1, 'Cliente Manual', $2, 'manual')",
  [F.orgA, "+5547998877665"],
);

try {
  await asService();

  // ------------------------------------------------------------------
  // 1. Registro idempotente do outbox
  // ------------------------------------------------------------------
  const first = (await c.query(REGISTER, [KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date().toISOString(), phone: PHONE, text: "Olá" }), 300])).rows[0].result;
  check("registro novo cria pendência", [first.status, first.reactivated], ["pending", false]);

  const again = (await c.query(REGISTER, [KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date().toISOString(), phone: PHONE, text: "Olá" }), 300])).rows[0].result;
  check("mesma chave não reenvia nem duplica", [again.outbox_id === first.outbox_id, again.status, again.reactivated], [true, "pending", false]);

  await asOwner();
  const duplicateCount = (await c.query(
    "select count(*)::int as n from public.message_outbox where idempotency_key = $1",
    [KEY],
  )).rows[0].n;
  check("nunca existem duas linhas para a mesma chave", duplicateCount, 1);
  await asService();

  // Transição para falha definitiva e reativação segura.
  const failed = (await c.query(ADVANCE, [first.outbox_id, ["pending"], "failed", null, "socket_error", null])).rows[0].result;
  check("falha antes do envio é terminal e segura", [failed.ok, failed.status], [true, "failed"]);
  await expectError("failed não transiciona via advance", ADVANCE, [first.outbox_id, ["failed"], "pending", null, null, null], "22023");

  const reactivated = (await c.query(REGISTER, [KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date().toISOString(), phone: PHONE, text: "Olá de novo" }), 300])).rows[0].result;
  check("chave failed reativa para pending", [reactivated.status, reactivated.reactivated, reactivated.outbox_id === first.outbox_id], ["pending", true, true]);

  await asOwner();
  const reset = (await c.query("select attempts, last_error, external_message_id from public.message_outbox where id = $1", [first.outbox_id])).rows[0];
  check("reativação limpa erros e tentativas", [reset.attempts, reset.last_error, reset.external_message_id], [0, null, null]);
  await asService();

  // pending -> sent -> persist_pending -> completed (fluxo feliz).
  const sent = (await c.query(ADVANCE, [first.outbox_id, ["pending"], "sent", "ext-echo-1", null, 60])).rows[0].result;
  check("disparo confirmado marca sent", [sent.ok, sent.status], [true, "sent"]);
  await expectError("sent não regride para ambiguous", ADVANCE, [first.outbox_id, ["sent"], "ambiguous", null, null, null], "22023");
  const persisted = (await c.query(ADVANCE, [first.outbox_id, ["sent"], "persist_pending", null, "supabase_500", 30])).rows[0].result;
  check("falha de banco após envio fica em persist_pending", [persisted.ok, persisted.status], [true, "persist_pending"]);
  await expectError("persist_pending não volta para sent", ADVANCE, [first.outbox_id, ["persist_pending"], "sent", null, null, null], "22023");
  const completed = (await c.query(ADVANCE, [first.outbox_id, ["persist_pending"], "completed", null, null, null])).rows[0].result;
  check("reconciliação conclui persist_pending", [completed.ok, completed.status], [true, "completed"]);
  const completedAgain = (await c.query(REGISTER, [KEY, F.connA, JID, JSON.stringify({ text: "x" }), 300])).rows[0].result;
  check("completed nunca reativa reenvio", [completedAgain.status, completedAgain.reactivated], ["completed", false]);

  // ------------------------------------------------------------------
  // 2. Estado ambíguo: nunca volta para pending; eco resolve
  // ------------------------------------------------------------------
  const AMB_KEY = "audit-outbox-key-ambiguous";
  const amb = (await c.query(REGISTER, [AMB_KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(), phone: PHONE, text: "Confirmar" }), 300])).rows[0].result;
  await c.query(ADVANCE, [amb.outbox_id, ["pending"], "ambiguous", null, "send_timeout", null]);
  await expectError("ambiguous nunca volta para pending (sem reenvio automático)", ADVANCE, [amb.outbox_id, ["ambiguous"], "pending", null, null, null], "22023");

  // Sem eco no banco: lookup negativo dentro da janela.
  const echoMissing = (await c.query(ECHO, [F.connA, JID, new Date(Date.now() - 15 * 60 * 1000).toISOString(), new Date().toISOString(), "Confirmar"])).rows[0].found;
  check("sem mensagem outbound correspondente não há eco", echoMissing, false);

  // Eco real: ingere o envio outbound e verifica a evidência.
  const echoIngest = (await c.query(INGEST, [
    F.connA, "audit-echo-message", "outbound", "text", "Confirmar",
    PHONE, null, null, new Date().toISOString(), null, null, null,
    "live", JID, "direct", null, null,
  ])).rows[0].result;
  check("eco outbound persiste via ingestão", echoIngest.deduplicated, false);
  const echoFound = (await c.query(ECHO, [F.connA, JID, new Date(Date.now() - 15 * 60 * 1000).toISOString(), new Date().toISOString(), "Confirmar"])).rows[0].found;
  check("eco encontrado resolve ambíguo sem reenvio", echoFound, true);
  const echoWrongContent = (await c.query(ECHO, [F.connA, JID, new Date(Date.now() - 15 * 60 * 1000).toISOString(), new Date().toISOString(), "Outro texto"])).rows[0].found;
  check("eco exige o conteúdo enviado", echoWrongContent, false);
  const echoWrongWindow = (await c.query(ECHO, [F.connA, JID, new Date(Date.now() + 60 * 60 * 1000).toISOString(), new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), "Confirmar"])).rows[0].found;
  check("eco respeita a janela de disparo", echoWrongWindow, false);
  const echoOtherTenant = (await c.query(ECHO, [F.connB, JID, new Date(Date.now() - 15 * 60 * 1000).toISOString(), new Date().toISOString(), "Confirmar"])).rows[0].found;
  check("eco não vaza entre conexões/tenants", echoOtherTenant, false);
  const ambResolved = (await c.query(ADVANCE, [amb.outbox_id, ["ambiguous"], "completed", null, null, null])).rows[0].result;
  check("ambíguo resolvido vira completed", [ambResolved.ok, ambResolved.status], [true, "completed"]);

  // ------------------------------------------------------------------
  // 3. Claim com lease para o worker
  // ------------------------------------------------------------------
  const WORK_KEY = "audit-outbox-key-worker";
  const work = (await c.query(REGISTER, [WORK_KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date().toISOString(), phone: PHONE, text: "Worker" }), 300])).rows[0].result;
  await c.query(ADVANCE, [work.outbox_id, ["pending"], "sent", "ext-worker", null, 60]);
  await c.query(ADVANCE, [work.outbox_id, ["sent"], "persist_pending", null, "supabase_500", 5]);
  // next_attempt_at no passado para simular vencimento do backoff.
  await asOwner();
  await c.query("update public.message_outbox set next_attempt_at = now() - interval '1 minute' where id = $1", [work.outbox_id]);
  await asService();
  const claimed = (await c.query(CLAIM, [["persist_pending"], 10, 60])).rows;
  const claimedRow = claimed.find((entry) => entry.row.id === work.outbox_id)?.row;
  check("worker reivindicar persist_pending vencido", [claimedRow?.status, claimedRow?.attempts, claimedRow?.external_message_id], ["persist_pending", 1, "ext-worker"]);
  // Linha pendente recém-registrada (backoff de 300s) não pode ser reivindicada.
  const NOT_DUE_KEY = "audit-outbox-key-not-due";
  const notDueRow = (await c.query(REGISTER, [NOT_DUE_KEY, F.connA, JID, JSON.stringify({ requestedAt: new Date().toISOString(), phone: PHONE, text: "Ainda não" }), 300])).rows[0].result;
  const claimedPending = (await c.query(CLAIM, [["pending"], 100, 60])).rows;
  const notDue = claimedPending.some((entry) => entry.row.id === notDueRow.outbox_id);
  check("linha dentro do backoff não é reivindicada", notDue, false);
  await c.query(ADVANCE, [work.outbox_id, ["persist_pending"], "completed", null, null, null]);
  await c.query(ADVANCE, [notDueRow.outbox_id, ["pending"], "failed", null, "audit_cleanup", null]);

  // ------------------------------------------------------------------
  // 4. Fila durável de ingestão: idempotência estrita
  // ------------------------------------------------------------------
  const staged = (await c.query(STAGE, [F.connA, JID, "audit-dup-1", "live", JSON.stringify({ content: "duplicada" }), "supabase_500", 30])).rows[0].result;
  check("staging cria pendência", [staged.status, staged.queued], ["pending", true]);
  const restaged = (await c.query(STAGE, [F.connA, JID, "audit-dup-1", "history", JSON.stringify({ content: "duplicada" }), "supabase_500", 30])).rows[0].result;
  check("re-staging não duplica a linha", restaged.queued, true);
  await asOwner();
  const queueCount = (await c.query(
    "select count(*)::int as n from public.ingestion_queue where session_id = $1 and remote_jid = $2 and external_message_id = $3",
    [F.connA, JID, "audit-dup-1"],
  )).rows[0].n;
  check("existe exatamente uma linha por identidade de evento", queueCount, 1);
  await asService();
  const finalized = (await c.query(FINALIZE, [F.connA, JID, "audit-dup-1", "completed", null])).rows[0].result;
  check("finalização marca completed", [finalized.ok, finalized.status], [true, "completed"]);
  const afterFinalize = (await c.query(STAGE, [F.connA, JID, "audit-dup-1", "live", JSON.stringify({ content: "duplicada" }), null, 30])).rows[0].result;
  check("completed nunca é re-enfileirado", [afterFinalize.status, afterFinalize.queued], ["completed", false]);
  const disc = (await c.query(STAGE, [F.connA, JID, "audit-dup-2", "live", JSON.stringify({ content: "x" }), null, 30])).rows[0].result;
  const discarded = (await c.query(FINALIZE, [F.connA, JID, "audit-dup-2", "discarded", "max_attempts_exceeded"])).rows[0].result;
  check("dead letter registra motivo explícito", [disc.queued, discarded.ok, discarded.status], [true, true, "discarded"]);
  const pendingList = (await c.query(
    "select count(*)::int as n from public.list_pending_baileys_ingestion_retries(500) as entry where entry ->> 'external_message_id' like 'audit-%'",
  )).rows[0].n;
  check("lista de reidratação ignora finais", pendingList, 0);

  // ------------------------------------------------------------------
  // 5. Resolução de identidade do cliente (0033)
  // ------------------------------------------------------------------
  // Cliente manual (fixture da fase de limpeza): sync nunca sobrescreve.
  await asOwner();
  const manualBefore = (await c.query("select name, name_source from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, PHONE])).rows[0];
  check("fixture manual aplicada", [manualBefore.name, manualBefore.name_source], ["Cliente Manual", "manual"]);
  await asService();

  await c.query(PROFILE, [F.connA, PHONE, "Nome do Push", "https://whatsapp.net/avatar/1.jpg"]);
  await asOwner();
  const manualAfter = (await c.query("select name, name_source, avatar_url from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, PHONE])).rows[0];
  check("nome manual nunca é sobrescrito", manualAfter.name, "Cliente Manual");
  check("avatar válido é preenchido", manualAfter.avatar_url, "https://whatsapp.net/avatar/1.jpg");
  await asService();
  await c.query(PROFILE, [F.connA, PHONE, null, null]);
  await asOwner();
  const avatarKept = (await c.query("select avatar_url from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, PHONE])).rows[0];
  check("avatar nunca é apagado por NULL", avatarKept.avatar_url, "https://whatsapp.net/avatar/1.jpg");
  await asService();

  // Cliente automático (phone -> whatsapp): nomes defasados são atualizados.
  const AUTO_PHONE = "+5547998877664";
  const AUTO_JID = "5547998877664@s.whatsapp.net";
  await c.query(INGEST, [
    F.connA, "audit-auto-1", "inbound", "text", "oi",
    AUTO_PHONE, "Nome Antigo", "Nome Antigo", new Date().toISOString(), null, null, null,
    "live", AUTO_JID, "direct", null, null,
  ]);
  await asOwner();
  const auto1 = (await c.query("select name, name_source from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, AUTO_PHONE])).rows[0];
  check("primeiro contato entra como whatsapp", [auto1.name, auto1.name_source], ["Nome Antigo", "whatsapp"]);
  await asService();
  await c.query(PROFILE, [F.connA, AUTO_PHONE, "Nome Novo", null]);
  await asOwner();
  const auto2 = (await c.query("select name, name_source, avatar_url from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, AUTO_PHONE])).rows[0];
  check("fonte mais confiável atualiza nome não-manual", auto2.name, "Nome Novo");
  check("sync sem foto não apaga avatar inexistente", auto2.avatar_url, null);
  await asService();

  // Ingestão não regride nome manual.
  await c.query(INGEST, [
    F.connA, "audit-manual-echo", "inbound", "text", "oi",
    PHONE, "Push Name Qualquer", "Push Name Qualquer", new Date().toISOString(), null, null, null,
    "live", JID, "direct", null, null,
  ]);
  await asOwner();
  const manualFinal = (await c.query("select name, name_source from public.customers where organization_id = $1 and phone_number = $2", [F.orgA, PHONE])).rows[0];
  check("ingestão não sobrescreve nome manual", [manualFinal.name, manualFinal.name_source], ["Cliente Manual", "manual"]);

  // View: precedência e coluna de origem.
  const manualSummary = (await c.query(
    "select customer_name, customer_avatar, customer_name_source from public.conversation_summaries where customer_phone = $1",
    [PHONE],
  )).rows[0];
  check("view expõe nome resolvido e origem", [manualSummary?.customer_name, manualSummary?.customer_name_source], ["Cliente Manual", "manual"]);

  // Fallback de telefone formatado quando não há nome do WhatsApp.
  const PHONE_ONLY = "+5547998877663";
  const PHONE_ONLY_JID = "5547998877663@s.whatsapp.net";
  await asService();
  await c.query(INGEST, [
    F.connA, "audit-phone-only", "inbound", "text", "oi",
    PHONE_ONLY, null, null, new Date().toISOString(), null, null, null,
    "live", PHONE_ONLY_JID, "direct", null, null,
  ]);
  await asOwner();
  const phoneOnly = (await c.query(
    "select customer_name, customer_name_source from public.conversation_summaries where customer_phone = $1",
    [PHONE_ONLY],
  )).rows[0];
  check("sem nome, a view mantém telefone legível", [phoneOnly.customer_name, phoneOnly.customer_name_source], [PHONE_ONLY, "phone"]);
  await asService();

  // ------------------------------------------------------------------
  // 6. Fronteira de segurança
  // ------------------------------------------------------------------
  await c.query("set role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ uid: F.uidA, role: "authenticated" })]);
  await expectError("authenticated não registra outbox", REGISTER, [KEY, F.connA, JID, JSON.stringify({}), 300], "42501");
  await expectError("authenticated não reivindica outbox", CLAIM, [["pending"], 10, 60], "42501");
  await expectError("authenticated não faz staging de ingestão", STAGE, [F.connA, JID, "x", "live", JSON.stringify({}), null, 30], "42501");
  await expectError("authenticated não lê message_outbox", "select * from public.message_outbox", [], "42501");
  await expectError("authenticated não lê ingestion_queue", "select * from public.ingestion_queue", [], "42501");

  console.log(`\n=== OUTBOX/INGESTION AUDIT: ${passed} passed ===`);
} finally {
  await c.end();
}