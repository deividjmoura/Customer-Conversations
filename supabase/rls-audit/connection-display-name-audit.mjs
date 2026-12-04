// Integração PostgreSQL real da RPC de nome visual; usa fixture de dois tenants
// e transação revertida para não deixar alterações entre auditorias.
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
  await c.query("savepoint rename_reject");
  let error;
  try { await c.query(sql, params); } catch (caught) { error = caught; }
  await c.query("rollback to savepoint rename_reject");
  check(name + " SQLSTATE", error?.code ?? null, code);
  check(name + " error", error?.message ?? null, message);
}
const one = async (sql, params) => (await c.query(sql, params)).rows[0];

await c.connect();
try {
  await c.query("begin");
  await asPostgres();

  check(
    "authenticated tem EXECUTE na RPC de rename",
    (await one("select has_function_privilege('authenticated','public.rename_whatsapp_connection(uuid,text)','execute') ok")).ok,
    true,
  );
  check(
    "anon não tem EXECUTE na RPC de rename",
    (await one("select has_function_privilege('anon','public.rename_whatsapp_connection(uuid,text)','execute') ok")).ok,
    false,
  );
  await asAuthenticated(F.uidA);
  const renamed = await one("select public.rename_whatsapp_connection($1,$2) value", [F.connA, "Atendimento principal"]);
  check("admin renomeia conexão do próprio tenant", renamed.value, "Atendimento principal");
  await asPostgres();
  const own = await one("select display_name from public.whatsapp_connections where id=$1 and organization_id=$2", [F.connA, F.orgA]);
  check("nome persiste somente na conexão alvo", own.display_name, "Atendimento principal");

  await asAuthenticated(F.uidA);
  await rejected(
    "admin A não renomeia conexão de B",
    "select public.rename_whatsapp_connection($1,$2)",
    [F.connB, "Vendas"],
    "P0002",
    "connection_not_found",
  );

  await asPostgres();
  await c.query("update public.profiles set role='member' where id=$1", [F.uidA]);
  await asAuthenticated(F.uidA);
  await rejected(
    "membro sem papel admin não renomeia",
    "select public.rename_whatsapp_connection($1,$2)",
    [F.connA, "Não autorizado"],
    "42501",
    "admin_required",
  );

  await asPostgres();
  await c.query("update public.profiles set role='admin' where id=$1", [F.uidA]);
  await asAuthenticated(F.uidA);
  await rejected(
    "nome acima de 80 caracteres é recusado",
    "select public.rename_whatsapp_connection($1,$2)",
    [F.connA, "x".repeat(81)],
    "22023",
    "invalid_connection_display_name",
  );

  const cleared = await one("select public.rename_whatsapp_connection($1,null) value", [F.connA]);
  check("admin pode limpar rótulo e voltar ao telefone", cleared.value, null);
  await asPostgres();
  const afterClear = await one("select display_name from public.whatsapp_connections where id=$1", [F.connA]);
  check("limpeza do rótulo persiste NULL", afterClear.display_name, null);

  await asPostgres();
  const deletingConnection = (await one(
    "insert into public.whatsapp_connections (organization_id,seller_id,phone_number,account_type,connection_status,auto_connect) values ($1,$2,$3,'business','connected',true) returning id",
    [F.orgA, F.sellerA, "+554790000099"],
  )).id;
  await asServiceRole();
  const requested = (await one(
    "select public.request_whatsapp_connection_purge($1,$2,$3,$4) r",
    [deletingConnection, "+554790000099", F.uidA, F.connA],
  )).r;
  check("RPC administrativa marca a conexão de fixture para exclusão", requested.state, "deleting");
  await asAuthenticated(F.uidA);
  await rejected(
    "conexão em exclusão não pode ser renomeada",
    "select public.rename_whatsapp_connection($1,$2)",
    [deletingConnection, "Bloqueada"],
    "55000",
    "connection_deleting",
  );

  await asPostgres();
  const foreign = await one("select display_name from public.whatsapp_connections where id=$1 and organization_id=$2", [F.connB, F.orgB]);
  check("conexão do outro tenant permanece inalterada", foreign.display_name, null);

  console.log("\n=== CONNECTION DISPLAY NAME AUDIT: " + passed + " passed ===");
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
