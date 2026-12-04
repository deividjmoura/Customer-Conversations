import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE || "null");
assert(F?.connA && F?.custA && F?.custB && F?.convA && F?.convAWithForeignConnection);
const c = new Client({
  host: "127.0.0.1",
  port: 55432,
  user: "user",
  database: process.env.CC_AUDIT_DB ?? "cc_audit",
});
let passed = 0;
function check(name, result) {
  assert(result, name);
  console.log("[PASS] " + name);
  passed += 1;
}

await c.connect();
try {
  await c.query("begin");
  await c.query(
    "update public.conversations set updated_at = now() - interval '1 minute' where id = any($1::uuid[])",
    [[F.convA, F.convAWithForeignConnection]],
  );
  await c.query("update public.customers set name = phone_number, name_source = 'phone' where id = $1", [F.custA]);

  await c.query("set local role service_role");
  const result = await c.query(
    "select public.sync_baileys_contact_names($1, $2::jsonb) as updated",
    [
      F.connA,
      JSON.stringify([
        { phone_number: "+554791111111", display_name: "Nome atualizado pelo WhatsApp" },
        { phone_number: "+554792222222", display_name: "Nome de outro tenant" },
      ]),
    ],
  );
  check("sincronização atualiza apenas um contato da própria organização", result.rows[0].updated === 1);

  await c.query("reset role");
  const customer = await c.query(
    "select name, name_source from public.customers where id = $1",
    [F.custA],
  );
  check("nome do cliente é atualizado e marcado como origem WhatsApp",
    customer.rows[0].name === "Nome atualizado pelo WhatsApp" && customer.rows[0].name_source === "whatsapp");

  const ownConversation = await c.query(
    "select updated_at > now() - interval '30 seconds' as refreshed from public.conversations where id = $1",
    [F.convA],
  );
  check("conversa da conexão recebe atualização para notificar o dashboard", ownConversation.rows[0].refreshed === true);

  const foreignConversation = await c.query(
    "select updated_at < now() - interval '30 seconds' as untouched from public.conversations where id = $1",
    [F.convAWithForeignConnection],
  );
  check("conversa ligada a outra conexão permanece intacta", foreignConversation.rows[0].untouched === true);

  const otherTenant = await c.query(
    "select name from public.customers where id = $1",
    [F.custB],
  );
  check("contato de outra organização permanece intacto", otherTenant.rows[0].name === "Customer B");

  await c.query("reset role");
  await c.query(
    "update public.customers set name = 'Nome manual', name_source = 'manual' where id = $1",
    [F.custA],
  );
  await c.query("set local role service_role");
  const manualSync = await c.query(
    "select public.sync_baileys_contact_names($1, $2::jsonb) as updated",
    [F.connA, JSON.stringify([{ phone_number: "+554791111111", display_name: "Nome remoto" }])],
  );
  check("nome definido manualmente nunca é sobrescrito", manualSync.rows[0].updated === 0);
  await c.query("reset role");
  const manualName = await c.query("select name, name_source from public.customers where id = $1", [F.custA]);
  check("origem manual é preservada", manualName.rows[0].name === "Nome manual" && manualName.rows[0].name_source === "manual");

  console.log("\n=== CONTACT NAME SYNC AUDIT: " + passed + " passed ===");
} finally {
  await c.query("rollback");
  await c.end();
}
