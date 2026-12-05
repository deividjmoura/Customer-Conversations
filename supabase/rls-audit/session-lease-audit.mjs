import { Client } from "pg";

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

try {
  // 1. Authenticated/anon cannot touch lease RPCs or private table
  let authBlocked = false;
  try {
    await authA.query("select public.acquire_whatsapp_session_lease($1::uuid, 'attacker', 90)", [F.connA]);
  } catch (err) {
    authBlocked = err.code === "42501";
  }
  check("0046: authenticated bloqueado em acquire_whatsapp_session_lease", authBlocked);

  let directTableBlocked = false;
  try {
    await svc.query("select count(*) from private.whatsapp_session_leases");
  } catch (err) {
    directTableBlocked = err.code === "42501";
  }
  check("0046: tabela private.whatsapp_session_leases bloqueada contra acesso direto", directTableBlocked);

  // 2. Mutual exclusion between Instance A and Instance B
  const acqA = (
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-a', 90) as res", [F.connA])
  ).rows[0].res;
  check("0046: instance-a adquire lease inicial (epoch=1)",
    acqA.acquired === true && acqA.holder_id === "instance-a" && Number(acqA.lease_epoch) === 1);

  const acqB = (
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-b', 90) as res", [F.connA])
  ).rows[0].res;
  check("0046: instance-b é bloqueada enquanto lease de instance-a está vigente",
    acqB.acquired === false && acqB.holder_id === "instance-a" && Number(acqB.lease_epoch) === 1);

  // 3. Heartbeat renewal by same holder preserves epoch
  const renewA = (
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-a', 90) as res", [F.connA])
  ).rows[0].res;
  check("0046: heartbeat de instance-a renova lease preservando epoch=1",
    renewA.acquired === true && Number(renewA.lease_epoch) === 1);

  // 4. Non-holder cannot release another holder's lease
  const releaseByB = (
    await svc.query("select public.release_whatsapp_session_lease($1::uuid, 'instance-b') as ok", [F.connA])
  ).rows[0].ok;
  check("0046: instance-b não consegue liberar lease pertencente a instance-a", releaseByB === false);

  // 5. Expiry takeover increments fencing epoch
  await superClient.query(
    "update private.whatsapp_session_leases set expires_at = now() - interval '1 second' where connection_id = $1::uuid",
    [F.connA],
  );
  const takeoverB = (
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-b', 90) as res", [F.connA])
  ).rows[0].res;
  check("0046: após expiração TTL, instance-b assume lease com incremento de epoch=2",
    takeoverB.acquired === true && takeoverB.holder_id === "instance-b" && Number(takeoverB.lease_epoch) === 2);

  // 6. Clean release on SIGTERM allows immediate handoff
  const releaseByB2 = (
    await svc.query("select public.release_whatsapp_session_lease($1::uuid, 'instance-b') as ok", [F.connA])
  ).rows[0].ok;
  const handoffA = (
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-a', 90) as res", [F.connA])
  ).rows[0].res;
  check("0046: release explícito permite handoff imediato em rolling deploy",
    releaseByB2 === true && handoffA.acquired === true && handoffA.holder_id === "instance-a");

  await svc.query("select public.release_whatsapp_session_lease($1::uuid, 'instance-a')", [F.connA]);

  // 7. Concurrent race across 5 parallel PostgreSQL connections yields exactly 1 winner
  const raceClients = await Promise.all([1, 2, 3, 4, 5].map(() => serviceClient()));
  try {
    const raceResults = await Promise.all(
      raceClients.map((client, idx) =>
        client
          .query("select public.acquire_whatsapp_session_lease($1::uuid, $2, 90) as res", [
            F.connA,
            `race-holder-${idx}`,
          ])
          .then((r) => r.rows[0].res),
      ),
    );
    const winners = raceResults.filter((r) => r.acquired === true);
    check(
      "0046: corrida concorrente de 5 instâncias concede lease a exatamente 1 vencedor",
      winners.length === 1 && raceResults.every((r) => r.holder_id === winners[0]?.holder_id),
    );
    if (winners[0]?.holder_id) {
      await svc.query("select public.release_whatsapp_session_lease($1::uuid, $2)", [
        F.connA,
        winners[0].holder_id,
      ]);
    }
  } finally {
    await Promise.all(raceClients.map((c) => c.end()));
  }

  // 8. Organization-level deletion guard blocks new lease acquisition
  await superClient.query(
    "update public.organizations set deletion_requested_at = now() where id = $1::uuid",
    [F.orgA],
  );
  let orgDeleteBlocked = false;
  try {
    await svc.query("select public.acquire_whatsapp_session_lease($1::uuid, 'instance-a', 90)", [
      F.connA,
    ]);
  } catch (err) {
    orgDeleteBlocked = err.code === "55000" && String(err.message).includes("connection_deleting");
  } finally {
    await superClient.query(
      "update public.organizations set deletion_requested_at = null where id = $1::uuid",
      [F.orgA],
    );
  }
  check("0046: exclusão de organização bloqueia aquisição de lease de sessão", orgDeleteBlocked);

  console.log(`\n=== SESSION LEASE AUDIT: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
} finally {
  await authA.end();
  await svc.end();
  await superClient.end();
}
