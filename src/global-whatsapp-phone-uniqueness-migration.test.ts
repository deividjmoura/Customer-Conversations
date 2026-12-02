import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../supabase/migrations",
);

const migration = readFileSync(
  path.join(migrationsDir, "0026_global_whatsapp_phone_uniqueness.sql"),
  "utf8",
);

describe("0026 — unicidade global de telefone WhatsApp", () => {
  it("detecta grupos duplicados antes de tentar criar o índice", () => {
    const preflightIndex = migration.indexOf("group by wc.phone_number");
    const duplicateCheck = migration.indexOf("having count(*) > 1");
    const failure = migration.indexOf("cannot_create_global_whatsapp_phone_unique_index");
    const createIndex = migration.indexOf(
      "create unique index whatsapp_connections_phone_number_global_uidx",
    );

    expect(preflightIndex).toBeGreaterThan(-1);
    expect(duplicateCheck).toBeGreaterThan(preflightIndex);
    expect(failure).toBeGreaterThan(duplicateCheck);
    expect(createIndex).toBeGreaterThan(failure);
    expect(migration).toContain("using errcode = '23505'");
  });

  it("cria índice único somente por telefone, sem limitar a organização", () => {
    expect(migration).toMatch(
      /create unique index whatsapp_connections_phone_number_global_uidx\s+on public\.whatsapp_connections \(phone_number\);/i,
    );
    expect(migration).not.toMatch(
      /create unique index[\s\S]{0,240}\(organization_id\s*,\s*phone_number\)/i,
    );
  });

  it("não apaga nem reassocia registros existentes automaticamente", () => {
    expect(migration).not.toMatch(/\bdelete\s+from\s+public\.whatsapp_connections\b/i);
    expect(migration).not.toMatch(/\bupdate\s+public\.whatsapp_connections\b/i);
  });

  it("comporta nulos: phone_number é NOT NULL desde a 0001 e o índice usa o padrão NULLS DISTINCT", () => {
    // A tabela nasce com phone_number NOT NULL e nenhuma migration posterior
    // removeu a restrição — valores nulos não ocorrem na prática. Com a
    // coluna NOT NULL, o padrão do PostgreSQL (NULLS DISTINCT) é suficiente:
    // o índice global não precisa de NULLS NOT DISTINCT para garantir a
    // unicidade, e mantê-lo no padrão mantém o erro do preflight como única
    // trava de duplicidade.
    const initSchema = readFileSync(
      path.join(migrationsDir, "0001_init_schema.sql"),
      "utf8",
    );
    expect(initSchema).toMatch(
      /create table if not exists public\.whatsapp_connections\s*\([^;]*?phone_number\s+text\s+not\s+null/is,
    );
    expect(migration).not.toMatch(/nulls\s+not\s+distinct/i);
  });
});
