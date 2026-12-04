// Only the disposable local PostgreSQL harness. Never reads DATABASE_URL or linked Supabase.
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const db = `cc_test_${randomUUID().replaceAll("-", "")}`;
const options = { host: "127.0.0.1", port: 55432, user: "user", password: process.env.PGPASSWORD ?? "audit" };
const admin = new Client({ ...options, database: "postgres" });
await admin.connect();
let client;
try {
  await admin.query(`create database ${db}`);
  client = new Client({ ...options, database: db });
  await client.connect();
  await client.query(await readFile("supabase/rls-audit/bootstrap.sql", "utf8"));
  for (const migration of (await readdir("supabase/migrations")).filter((n) => n.endsWith(".sql")).sort()) {
    console.log(`Applying ${migration}`);
    await client.query(await readFile(`supabase/migrations/${migration}`, "utf8"));
  }
  const env = { ...process.env, CC_AUDIT_DB: db, PGPASSWORD: options.password };
  env.FIXTURE = execFileSync(process.execPath, ["supabase/rls-audit/fixture.mjs"], { env, encoding: "utf8" });
  for (const script of ["rls_audit", "group-broadcast-audit", "ingestion-contract-audit", "connection-inbox-audit", "connection-purge-audit", "auth-provisioning-audit"]) {
    execFileSync(process.execPath, [`supabase/rls-audit/${script}.mjs`], { env, stdio: "inherit" });
  }
} finally {
  await client?.end();
  await admin.query(`drop database if exists ${db} with (force)`);
  await admin.end();
}
