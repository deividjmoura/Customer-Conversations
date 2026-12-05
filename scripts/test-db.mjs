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
  const migrationDirectory = "supabase/migrations";
  const availableMigrations = new Set(
    (await readdir(migrationDirectory)).filter((name) => name.endsWith(".sql")),
  );
  const orderedMigrations = (await readFile("supabase/migrations.order", "utf8"))
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const listedNames = orderedMigrations.map((entry) => entry.startsWith(`${migrationDirectory}/`)
    ? entry.slice(migrationDirectory.length + 1)
    : "");
  const missingMigrations = listedNames.filter((name) => !name || !availableMigrations.has(name));
  const unlistedMigrations = [...availableMigrations].filter((name) => !listedNames.includes(name));
  if (missingMigrations.length || unlistedMigrations.length || new Set(listedNames).size !== listedNames.length) {
    throw new Error(
      `Migration manifest mismatch. Missing: ${missingMigrations.join(", ") || "none"}; unlisted: ${unlistedMigrations.join(", ") || "none"}.`,
    );
  }
  for (const migration of orderedMigrations) {
    console.log(`Applying ${migration}`);
    await client.query(await readFile(migration, "utf8"));
  }
  const env = { ...process.env, CC_AUDIT_DB: db, PGPASSWORD: options.password };
  env.FIXTURE = execFileSync(process.execPath, ["supabase/rls-audit/fixture.mjs"], { env, encoding: "utf8" });
  for (const script of [
    "rls_audit",
    "group-broadcast-audit",
    "ingestion-contract-audit",
    "connection-inbox-audit",
    "contact-name-sync-audit",
    "connection-purge-audit",
    "connection-display-name-audit",
    "organization-deletion-audit",
    "message-integrity-audit",
    "session-lease-audit",
    "auth-provisioning-audit",
  ]) {
    execFileSync(process.execPath, [`supabase/rls-audit/${script}.mjs`], { env, stdio: "inherit" });
  }
} finally {
  await client?.end();
  await admin.query(`drop database if exists ${db} with (force)`);
  await admin.end();
}
