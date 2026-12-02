import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Contratos da RPC `list_baileys_connections` entre produção e integração.
 *
 * A migração 0018 recria a função publicada pela 0016 de produção. O runtime
 * antigo em execução (produção) lê `item.id` e `connection.account_type`;
 * o runtime novo lê `row.connection_id` e `row.auto_connect`. Para que a
 * aplicação das migrações nunca quebre a restauração — inclusive se o
 * serviço antigo reiniciar depois das migrações — a assinatura nova é um
 * SUPERCONJUNTO: colunas novas + colunas antigas preservadas.
 *
 * Este teste é estático (lê o SQL) para poder rodar no CI sem banco; a
 * validação comportamental é feita no harness de migrações em PostgreSQL
 * isolado e nos testes do whatsapp-service (contrato antigo de inventário).
 */

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../supabase/migrations",
);

function readMigration(name: string): string {
  return readFileSync(path.join(migrationsDir, name), "utf8");
}

function functionBody(sql: string, signature: string): string {
  const start = sql.indexOf(signature);
  if (start === -1) return "";
  const end = sql.indexOf("revoke all on function", start);
  return sql.slice(start, end === -1 ? sql.length : end);
}

const sql0018 = readMigration("0018_connection_lifecycle.sql");
const sql0022 = readMigration("0022_prevent_whatsapp_connection_phone_reassignment.sql");

const listSignature = "create or replace function public.list_baileys_connections()";
const listBody = functionBody(sql0018, listSignature);

describe("0018 — RPC list_baileys_connections (superconjunto dos dois contratos)", () => {
  it("expõe o contrato novo consumido pelo runtime novo", () => {
    expect(listBody).toContain("returns table (");
    expect(listBody).toContain("connection_id uuid");
    expect(listBody).toContain("auto_connect boolean");
    expect(listBody).toContain("connection_status public.whatsapp_connection_status");
    // o SELECT alimenta as colunas novas
    expect(listBody).toContain("wc.auto_connect");
  });

  it("preserva o contrato antigo da produção (id, account_type) para o runtime antigo", () => {
    expect(listBody).toContain("id uuid");
    expect(listBody).toContain("account_type text");
    // `id` continua sendo a chave da conexão e `account_type` vem do cadastro
    expect(listBody).toContain("wc.account_type::text");
  });

  it("descarta a assinatura anterior antes de criar a nova", () => {
    const dropIndex = sql0018.indexOf("drop function if exists public.list_baileys_connections();");
    const createIndex = sql0018.indexOf(listSignature);
    expect(dropIndex).toBeGreaterThan(-1);
    expect(createIndex).toBeGreaterThan(dropIndex);
  });

  it("mantém a segurança service_role-only da produção", () => {
    expect(listBody).toContain("raise exception 'not_authorized' using errcode = '42501'");
    expect(sql0018).toContain(
      "revoke all on function public.list_baileys_connections() from public, anon, authenticated;",
    );
    expect(sql0018).toContain(
      "grant execute on function public.list_baileys_connections() to service_role;",
    );
  });
});

describe("0018 — ensure_whatsapp_connection valida p_account_type", () => {
  const ensureBody = functionBody(
    sql0018,
    "create or replace function public.ensure_whatsapp_connection(",
  );

  it("rejeita NULL explicitamente com invalid_account_type (22023)", () => {
    expect(ensureBody).toContain(
      "raise exception 'invalid_account_type' using errcode = '22023';",
    );
    const nullCheck = ensureBody.indexOf("if p_account_type is null then");
    expect(nullCheck).toBeGreaterThan(-1);
  });

  it("valida NULL antes da checagem combinada e da conversão para enum", () => {
    const nullCheck = ensureBody.indexOf("if p_account_type is null then");
    const combinedCheck = ensureBody.indexOf("not in ('personal', 'business')");
    const enumCast = ensureBody.indexOf("::public.whatsapp_account_type");
    expect(combinedCheck).toBeGreaterThan(nullCheck);
    expect(enumCast).toBeGreaterThan(nullCheck);
  });

  it("usa o mesmo código de erro da 0022 (mapeado para HTTP 400 na rota de pareamento)", () => {
    expect(sql0022).toContain(
      "raise exception 'invalid_account_type' using errcode = '22023';",
    );
  });
});
