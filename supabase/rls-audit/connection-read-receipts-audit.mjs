// Integração PostgreSQL real das RPCs de recibos de leitura (migration 0047).
// Usa fixture de dois tenants e transação revertida. Exercita efetivamente as
// funções — não apenas a existência do nome nem a busca por strings.
import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE);
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
let passed = 0;
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log("[PASS] " + name);
  passed++;
}
async function asAuthenticated(uid) {
  await c.query("reset role");
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ uid, sub: uid, role: "authenticated" }),
  ]);
}
async function asPostgres() {
  await c.query("reset role");
}
async function asServiceRole() {
  await c.query("reset role");
  await c.query("set local role service_role");
  await c.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ role: "service_role" }),
  ]);
}
async function rejected(name, sql, params, code, message) {
  await c.query("savepoint rr_reject");
  let error;
  try { await c.query(sql, params); } catch (caught) { error = caught; }
  await c.query("rollback to savepoint rr_reject");
  check(name + " SQLSTATE", error?.code ?? null, code);
  check(name + " error", error?.message ?? null, message);
}
const one = async (sql, params) => (await c.query(sql, params)).rows[0];

await c.connect();
try {
  await c.query("begin");
  await asPostgres();

  // --- Privilégios ---
  check(
    "authenticated tem EXECUTE na RPC set",
    (await one("select has_function_privilege('authenticated','public.set_whatsapp_connection_read_receipts(uuid,boolean)','execute') ok")).ok,
    true,
  );
  check(
    "anon não tem EXECUTE na RPC set",
    (await one("select has_function_privilege('anon','public.set_whatsapp_connection_read_receipts(uuid,boolean)','execute') ok")).ok,
    false,
  );
  check(
    "service_role tem EXECUTE na RPC get",
    (await one("select has_function_privilege('service_role','public.get_whatsapp_connection_read_receipts(uuid)','execute') ok")).ok,
    true,
  );
  check(
    "authenticated não tem EXECUTE na RPC get (service-only)",
    (await one("select has_function_privilege('authenticated','public.get_whatsapp_connection_read_receipts(uuid)','execute') ok")).ok,
    false,
  );

  // --- Compatibilidade com registros antigos: default false ---
  const before = await one("select send_read_receipts from public.whatsapp_connections where id=$1", [F.connA]);
  check("registro existente inicia com default false", before.send_read_receipts, false);

  // --- Problema A: conexão ativa (deletion_requested_at nulo) é válida ---
  await asAuthenticated(F.uidA);
  const enabled = await one("select public.set_whatsapp_connection_read_receipts($1,true) value", [F.connA]);
  check("admin ativa recibos na conexão ativa do próprio tenant", enabled.value, true);

  await asPostgres();
  const persisted = await one("select send_read_receipts from public.whatsapp_connections where id=$1 and organization_id=$2", [F.connA, F.orgA]);
  check("valor persiste somente na conexão alvo", persisted.send_read_receipts, true);

  // --- Idempotência: ativar novamente mantém true ---
  await asAuthenticated(F.uidA);
  const enabledAgain = await one("select public.set_whatsapp_connection_read_receipts($1,true) value", [F.connA]);
  check("re-ativar é idempotente", enabledAgain.value, true);

  // --- Desativar ---
  await asAuthenticated(F.uidA);
  const disabled = await one("select public.set_whatsapp_connection_read_receipts($1,false) value", [F.connA]);
  check("admin desativa recibos", disabled.value, false);

  // --- Isolar multi-tenant: conexão de outro tenant permanece inalterada ---
  await asPostgres();
  const otherTenant = await one("select send_read_receipts from public.whatsapp_connections where id=$1 and organization_id=$2", [F.connB, F.orgB]);
  check("conexão do outro tenant permanece false", otherTenant.send_read_receipts, false);

  // --- Problema A/B: conexão de outro tenant é recusada ---
  await asAuthenticated(F.uidA);
  await rejected(
    "admin A não altera recibos da conexão de B",
    "select public.set_whatsapp_connection_read_receipts($1,true)",
    [F.connB],
    "P0002",
    "connection_not_found",
  );

  // --- Membro sem papel admin não altera ---
  await asPostgres();
  await c.query("update public.profiles set role='member' where id=$1", [F.uidA]);
  await asAuthenticated(F.uidA);
  await rejected(
    "membro sem papel admin não altera recibos",
    "select public.set_whatsapp_connection_read_receipts($1,true)",
    [F.connA],
    "42501",
    "admin_required",
  );
  await asPostgres();
  await c.query("update public.profiles set role='admin' where id=$1", [F.uidA]);

  // --- RETURNING INTO: valor retornado reflete o estado persistido ---
  await asAuthenticated(F.uidA);
  const toggleOn = await one("select public.set_whatsapp_connection_read_receipts($1,true) value", [F.connA]);
  check("RETURNING INTO retorna o valor persistido (true)", toggleOn.value, true);

  // --- Getter via service_role ---
  await asServiceRole();
  const got = await one("select public.get_whatsapp_connection_read_receipts($1) value", [F.connA]);
  check("service_role lê o valor ativado", got.value, true);

  // --- Getter rejeita não-service_role (recusado pelo PostgreSQL antes do corpo) ---
  await asAuthenticated(F.uidA);
  await rejected(
    "authenticated não chama o getter (service-only)",
    "select public.get_whatsapp_connection_read_receipts($1)",
    [F.connA],
    "42501",
    "permission denied for function get_whatsapp_connection_read_receipts",
  );

  // --- Getter de conexão inexistente ---
  await asServiceRole();
  await rejected(
    "service_role getter de conexão inexistente",
    "select public.get_whatsapp_connection_read_receipts($1)",
    ["00000000-0000-0000-0000-000000000000"],
    "P0002",
    "connection_not_found",
  );

  // --- Conexão em exclusão não pode ser alterada ---
  await asPostgres();
  const deletingConnection = (await one(
    "insert into public.whatsapp_connections (organization_id, seller_id, phone_number, account_type, connection_status, auto_connect) values ($1,$2,$3,'business','connected',true) returning id",
    [F.orgA, F.sellerA, "+554790000098"],
  )).id;
  await asServiceRole();
  const requested = (await one(
    "select public.request_whatsapp_connection_purge($1,$2,$3,$4) r",
    [deletingConnection, "+554790000098", F.uidA, F.connA],
  )).r;
  check("RPC administrativa marca a conexão para exclusão", requested.state, "deleting");
  await asAuthenticated(F.uidA);
  await rejected(
    "conexão em exclusão não pode alterar recibos",
    "select public.set_whatsapp_connection_read_receipts($1,true)",
    [deletingConnection],
    "55000",
    "connection_deleting",
  );

  console.log("\n=== CONNECTION READ RECEIPTS AUDIT: " + passed + " passed ===");
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
