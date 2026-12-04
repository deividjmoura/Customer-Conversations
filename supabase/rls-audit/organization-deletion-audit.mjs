// Regressão de exclusão integral: legal_acceptances usa ON DELETE SET NULL
// para conexões, mas o guard do tenant bloqueia UPDATE enquanto a organização
// está sendo excluída. Verifica exclusão individual, purga integral e isolamento.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE);
const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
let passed = 0;
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`[PASS] ${name}`);
  passed++;
}
async function as(role) {
  await c.query("reset role");
  if (role === "service_role") {
    await c.query("set local role service_role");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "service_role" })]);
  } else {
    await c.query("set local role postgres");
  }
}
const one = async (sql, params) => (await c.query(sql, params)).rows[0];
const count = async (sql, params) => Number((await one(sql, params)).n);

await c.connect();
try {
  await c.query("begin");
  await as("postgres");

  const owner = randomUUID();
  const slug = `org-delete-${owner.replaceAll("-", "")}`;
  const org = (await one(
    "insert into organizations (name,slug,owner_user_id) values ('Deletion fixture',$1,$2) returning id",
    [slug, owner],
  )).id;
  await c.query("insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now())", [owner, `${owner}@delete-audit.invalid`]);
  await c.query("insert into profiles (id,organization_id,full_name,role) values ($1,$2,'Owner','admin')", [owner, org]);
  const seller = (await one("insert into sellers (organization_id,name,active) values ($1,'Deletion seller',true) returning id", [org])).id;
  const connectionSql = "insert into whatsapp_connections (organization_id,seller_id,phone_number,account_type,connection_status,auto_connect) values ($1,$2,$3,'business','connected',true) returning id";
  const individual = (await one(connectionSql, [org, seller, "+5547991000001"])).id;
  const primary = (await one(connectionSql, [org, seller, "+5547991000002"])).id;

  const acceptanceSql = "insert into legal_acceptances (user_id,organization_id,document_type,document_version,acceptance_scope,whatsapp_connection_id) values ($1,$2,'whatsapp_connection_consent','v1','connection',$3) returning id";
  const individualAcceptance = (await one(acceptanceSql, [owner, org, individual])).id;
  const organizationAcceptance = (await one(acceptanceSql, [owner, org, primary])).id;
  // Linha de outro tenant apontando para a conexão alvo: jamais deve ser apagada.
  const foreignAcceptance = (await one(acceptanceSql, [F.uidA, F.orgA, primary])).id;

  await as("service_role");
  const requestedIndividual = (await one(
    "select request_whatsapp_connection_purge($1,$2,$3,$4) r",
    [individual, "+5547991000001", owner, primary],
  )).r;
  check("solicitação individual autorizada", requestedIndividual.state, "deleting");
  await one("select purge_whatsapp_connection_data($1,$2)", [individual, "+5547991000001"]);

  await as("postgres");
  const individualRow = await one("select whatsapp_connection_id from legal_acceptances where id=$1", [individualAcceptance]);
  check("exclusão individual preserva o aceite e desvincula a conexão", individualRow.whatsapp_connection_id, null);
  check("conexão individual removida", await count("select count(*) n from whatsapp_connections where id=$1", [individual]), 0);

  await as("service_role");
  const requestedOrganization = (await one(
    "select request_organization_deletion($1,$2) r",
    [owner, slug],
  )).r;
  check("organização marcada para exclusão integral", requestedOrganization.state, "connections_pending");
  await one("select purge_whatsapp_connection_data($1,$2)", [primary, "+5547991000002"]);

  await as("postgres");
  check("aceite local removido junto com a organização em exclusão", await count("select count(*) n from legal_acceptances where id=$1", [organizationAcceptance]), 0);
  check("conexão principal purgada no fluxo integral", await count("select count(*) n from whatsapp_connections where id=$1", [primary]), 0);
  const foreign = await one("select organization_id,whatsapp_connection_id from legal_acceptances where id=$1", [foreignAcceptance]);
  check("aceite de outro tenant preservado e apenas desvinculado", [foreign.organization_id, foreign.whatsapp_connection_id], [F.orgA, null]);

  console.log(`\n=== ORGANIZATION DELETION AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
