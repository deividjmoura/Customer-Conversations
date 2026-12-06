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

describe("0018 — RPC list_baileys_connections (superconjunto dos dois contratos)", () => {
  const listBody = functionBody(sql0018, listSignature);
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

describe("0027 — restaura o filtro de vendedores ativos em list_baileys_connections", () => {
  const sql0027 = readMigration("0027_restore_active_seller_connections.sql");
  const sql0016 = readMigration("0016_list_baileys_connections.sql");
  const body0027 = functionBody(sql0027, listSignature);

  it("recria a função substituindo a definição anterior", () => {
    const dropIndex = sql0027.indexOf("drop function if exists public.list_baileys_connections();");
    const createIndex = sql0027.indexOf(listSignature);
    expect(dropIndex).toBeGreaterThan(-1);
    expect(createIndex).toBeGreaterThan(dropIndex);
  });

  it("restaura exatamente o filtro de vendedores ativos perdido na 0018", () => {
    // A 0016 original filtrava s.active = true; a recriação da 0018
    // deixou de filtrar e passou a devolver também conexões de
    // vendedores inativos, que o serviço passou a restaurar no boot.
    expect(sql0016).toContain("where s.active = true");
    expect(functionBody(sql0018, listSignature)).not.toContain("s.active");
    expect(body0027).toContain("where s.active = true");
  });

  it("preserva o superconjunto de colunas consumido pelos dois runtimes", () => {
    expect(body0027).toContain("connection_id uuid");
    expect(body0027).toContain("auto_connect boolean");
    expect(body0027).toContain("connection_status public.whatsapp_connection_status");
    expect(body0027).toContain("id uuid");
    expect(body0027).toContain("account_type text");
    expect(body0027).toContain("wc.auto_connect");
    expect(body0027).toContain("wc.account_type::text");
  });

  it("mantém a segurança service_role-only e recarrega o schema", () => {
    expect(body0027).toContain("raise exception 'not_authorized' using errcode = '42501'");
    expect(sql0027).toContain(
      "revoke all on function public.list_baileys_connections() from public, anon, authenticated;",
    );
    expect(sql0027).toContain(
      "grant execute on function public.list_baileys_connections() to service_role;",
    );
    expect(sql0027).toContain("notify pgrst, 'reload schema'");
  });

  it("não altera dados de conexões nem de vendedores", () => {
    expect(sql0027).not.toMatch(/\bdelete\s+from\b/i);
    expect(sql0027).not.toMatch(/\bupdate\s+public\./i);
    expect(sql0027).not.toMatch(/\binsert\s+into\b/i);
  });
});


const sql0028 = readMigration("0028_scoped_outbound_send_authorization.sql");
const sendBody0028 = functionBody(
  sql0028,
  "create or replace function public.send_outbound_message(",
);

describe("0028 — autorização de envio com escopo de tenant", () => {
  it("exige usuário autenticado e perfil admin", () => {
    expect(sendBody0028).toContain("if auth.uid() is null then");
    expect(sendBody0028).toContain("p.role");
    expect(sendBody0028).toContain("v_profile_role <> 'admin'");
    expect(sendBody0028).toContain("private.current_org_id()");
  });

  it("rejeita conversa inexistente ou de outro tenant", () => {
    expect(sendBody0028).toContain("c.id = p_conversation_id");
    expect(sendBody0028).toContain("c.organization_id = private.current_org_id()");
    expect(sendBody0028).toContain("raise exception 'conversation_not_found' using errcode = '22023'");
  });

  it("confirma que a conexão da conversa pertence à mesma organização", () => {
    const connectionCheck = sendBody0028.indexOf("from public.whatsapp_connections wc");
    const organizationCheck = sendBody0028.indexOf("wc.organization_id = v_org_id", connectionCheck);
    const customerCheck = sendBody0028.indexOf("from public.customers cu");
    const returnIndex = sendBody0028.indexOf("return jsonb_build_object");
    expect(connectionCheck).toBeGreaterThan(-1);
    expect(organizationCheck).toBeGreaterThan(connectionCheck);
    expect(customerCheck).toBeGreaterThan(organizationCheck);
    expect(returnIndex).toBeGreaterThan(customerCheck);
  });

  it("valida o cliente na mesma organização e telefone E.164 antes de liberar os dados", () => {
    expect(sendBody0028).toContain("cu.organization_id = v_org_id");
    expect(sendBody0028).toContain("cu.phone_number ~ '^\\+[1-9][0-9]{7,14}$'");
    expect(sendBody0028).toContain("'connection_id', v_connection_id");
    expect(sendBody0028).toContain("'phone', v_phone");
  });

  it("concede execução somente ao usuário autenticado e recarrega o schema", () => {
    expect(sql0028).toContain(
      "revoke all on function public.send_outbound_message(uuid) from public, anon, authenticated;",
    );
    expect(sql0028).toContain(
      "grant execute on function public.send_outbound_message(uuid) to authenticated;",
    );
    expect(sql0028).toContain("notify pgrst, 'reload schema'");
  });
});

describe("0031 — identidade independente de chats WhatsApp", () => {
  const sql0031 = readMigration("0031_whatsapp_group_broadcast_chats.sql");
  it("preserva conversas individuais e permite conversas sem customer para grupos", () => {
    expect(sql0031).toContain("alter column customer_id drop not null");
    expect(sql0031).toContain("chat_type in ('direct', 'group', 'broadcast')");
    expect(sql0031).toContain("uq_conversations_org_connection_chat");
    expect(sql0031).toContain("populate_conversation_chat_identity");
    expect(sql0031).toContain("conversation_chat_identity_required");
    expect(sql0031).toContain("ltrim(cust.phone_number");
    expect(sql0031).toContain("p_customer_phone ~");
    expect(sql0031).toContain("case when p_chat_type = 'direct' then null");
  });
  it("mantém a RPC de ingestão restrita ao service_role e validada por conexão", () => {
    expect(sql0031).toContain("ingest_baileys_message_v3");
    expect(sql0031).toContain("current_setting('role', true)");
    expect(sql0031).toContain("s.organization_id = wc.organization_id");
    expect(sql0031).toContain("grant execute on function public.ingest_baileys_message_v3");
    expect(sql0031).toContain("from public, anon, authenticated");
  });
  it("não aceita status como chat nem telefones inventados para grupos", () => {
    expect(sql0031).toContain("v_chat_jid = 'status@broadcast'");
    expect(sql0031).toContain("p_chat_type = 'group'");
    expect(sql0031).toContain("p_chat_type = 'broadcast'");
    expect(sql0031).toContain("p_customer_phone is null");
  });
  it("usa view com security_invoker e preserva as colunas antigas do dashboard", () => {
    expect(sql0031).toContain("with (security_invoker = true)");
    expect(sql0031).toContain("as customer_name");
    expect(sql0031).toContain("as customer_phone");
    expect(sql0031).toContain("c.chat_type");
  });
});

describe("0032 — documentos no pipeline v2 e idempotência de mídia outbound (#62)", () => {
  const sql0032 = readMigration("0032_whatsapp_document_and_outbound_media.sql");
  const attachV2Body = functionBody(
    sql0032,
    "create or replace function public.attach_baileys_message_media_v2(",
  );

  it("mantém o bucket whatsapp-media privado e estende a allowlist para documentos", () => {
    expect(sql0032).toContain("'whatsapp-media'");
    expect(sql0032).toContain("public = false");
    expect(sql0032).toContain("'application/pdf'");
    expect(sql0032).toContain("'application/vnd.openxmlformats-officedocument.wordprocessingml.document'");
  });

  it("estende attach_baileys_message_media_v2 para document preservando isolamento por chat_jid", () => {
    expect(attachV2Body).toContain("p_chat_jid text");
    expect(attachV2Body).toContain("and c.chat_jid = p_chat_jid");
    expect(attachV2Body).toContain("and m.message_type in ('image', 'audio', 'video', 'document')");
    expect(sql0032).toContain("grant execute on function public.attach_baileys_message_media_v2(");
  });

  it("protege as RPCs de idempotência outbound e órfãos com service_role", () => {
    expect(sql0032).toContain("claim_whatsapp_outbound_media_request");
    expect(sql0032).toContain("complete_whatsapp_outbound_media_request");
    expect(sql0032).toContain("release_whatsapp_outbound_media_request");
    expect(sql0032).toContain("list_orphaned_whatsapp_media");
    expect(sql0032).toContain("revoke all on public.whatsapp_outbound_media_requests");
  });
});

describe("0033 — encaminhamento de mensagens com escopo de tenant (#61)", () => {
  const sql0033 = readMigration("0033_message_forwarding.sql");
  const forwardAuthBody = functionBody(
    sql0033,
    "create or replace function public.authorize_message_forward(",
  );
  const markForwardBody = functionBody(
    sql0033,
    "create or replace function public.mark_baileys_message_forwarded(",
  );

  it("adiciona metadados de encaminhamento e atualiza list_conversation_messages", () => {
    expect(sql0033).toContain("add column if not exists is_forwarded boolean not null default false");
    expect(sql0033).toContain("add column if not exists forwarded_from_message_id uuid");
    expect(sql0033).toContain("create or replace function public.list_conversation_messages(");
  });

  it("valida mesmo tenant, papel admin, chat direto e conexão ativa antes de encaminhar", () => {
    expect(forwardAuthBody).toContain("v_profile_role <> 'admin'");
    expect(forwardAuthBody).toContain("private.current_org_id()");
    expect(forwardAuthBody).toContain("same_conversation_forward");
    expect(forwardAuthBody).toContain("target_chat_unsupported");
    expect(forwardAuthBody).toContain("target_connection_inactive");
    expect(forwardAuthBody).toContain("source_media_unavailable");
  });

  it("impede vínculo cross-tenant em mark_baileys_message_forwarded e restringe a service_role", () => {
    expect(markForwardBody).toContain("current_setting('role', true)");
    expect(markForwardBody).toContain("cross_tenant_forward_reference");
    expect(sql0033).toContain("grant execute on function public.mark_baileys_message_forwarded(");
  });
});

describe("0039 — exclusão definitiva de conexão com escopo por ID", () => {
  const sql0039 = readMigration("0039_whatsapp_connection_purge.sql");
  const reportBody = functionBody(sql0039, "create or replace function private.whatsapp_connection_purge_report(");
  const requestBody = functionBody(sql0039, "create or replace function public.request_whatsapp_connection_purge(");
  const purgeBody = functionBody(sql0039, "create or replace function public.purge_whatsapp_connection_data(");
  const mediaBody = functionBody(sql0039, "create or replace function public.list_whatsapp_connection_media_objects(");
  const sendBody = functionBody(sql0039, "create or replace function public.send_outbound_message(");
  const targetBody = functionBody(sql0039, "create or replace function public.send_outbound_target(");
  const listBody = functionBody(sql0039, listSignature);

  it("solicitação é service_role only: authenticated/anon não executam e a assinatura antiga é removida", () => {
    expect(sql0039).toContain("drop function if exists public.request_whatsapp_connection_purge(uuid, text);");
    expect(sql0039).toContain(
      "revoke all on function public.request_whatsapp_connection_purge(uuid, text, uuid, uuid) from public, anon, authenticated;",
    );
    expect(sql0039).toContain(
      "grant execute on function public.request_whatsapp_connection_purge(uuid, text, uuid, uuid) to service_role;",
    );
    expect(sql0039).not.toMatch(/grant execute on function public\.request_whatsapp_connection_purge\([^)]*\) to [^;]*authenticated/);
    expect(requestBody).toContain("current_setting('role', true), '') <> 'service_role'");
    expect(requestBody).not.toContain("auth.uid()");
  });

  it("banco revalida solicitante admin da mesma organização e telefone exato", () => {
    expect(requestBody).toContain("from public.profiles p where p.id = p_requested_by");
    expect(requestBody).toContain("v_role is distinct from 'admin'");
    expect(requestBody).toContain("wc.organization_id = v_org");
    expect(requestBody).toContain("for update");
    expect(requestBody).toContain("phone_confirmation_mismatch");
  });

  it("principal protegida no banco: falha fechada, registro privado e trigger em qualquer caminho", () => {
    const triggerBody = functionBody(sql0039, "create or replace function private.guard_whatsapp_connection_deletion_state(");
    expect(requestBody).toContain("raise exception 'primary_connection_unconfigured'");
    expect(requestBody).toContain("p_connection_id = p_primary_connection_id");
    expect(requestBody).toContain("raise exception 'primary_connection_protected'");
    expect(purgeBody).toContain("raise exception 'primary_connection_protected'");
    expect(triggerBody).toContain("private.whatsapp_purge_protected_connections");
    expect(triggerBody).toContain("raise exception 'primary_connection_protected'");
    expect(sql0039).toContain(
      "revoke all on table private.whatsapp_purge_protected_connections from public, anon, authenticated, service_role;",
    );
    expect(sql0039).toContain(
      "grant execute on function public.protect_whatsapp_primary_connection(uuid) to service_role;",
    );
    expect(sql0039).not.toMatch(/protect_whatsapp_primary_connection\(uuid\) to [^;]*authenticated/);
  });

  it("liberações internas usam autorização transacional privada, nunca GUC forjável", () => {
    expect(sql0039).not.toMatch(/set_config\(\s*'app\.whatsapp_purge/);
    expect(sql0039).not.toMatch(/current_setting\(\s*'app\.whatsapp_purge/);
    expect(sql0039).toContain("a.txid = txid_current()");
    expect(sql0039).toContain(
      "revoke all on table private.whatsapp_purge_authorizations from public, anon, authenticated, service_role;",
    );
  });

  it("histórico sem origem atribuível bloqueia sem inferência", () => {
    expect(reportBody).toContain("m.origin_connection_id is null");
    expect(reportBody).toContain("'unattributed_history'");
    expect(reportBody).toContain("'origin_outside_connection'");
    expect(reportBody).toContain("'cross_tenant_conversations'");
    expect(reportBody).toContain("'shared_media_reference'");
    expect(requestBody).toContain("raise exception 'purge_blocked'");
    expect(purgeBody).toContain("raise exception 'purge_blocked'");
  });

  it("apaga somente por connection_id, nunca por telefone de cliente, e preserva clientes", () => {
    expect(purgeBody).toContain("c.whatsapp_connection_id = v_row.id");
    expect(purgeBody).not.toMatch(/customer_phone|customers\b.*phone_number/i);
    expect(purgeBody).not.toMatch(/delete\s+from\s+public\.customers/i);
    expect(purgeBody).not.toMatch(/delete\s+from\s+public\.customer_notes/i);
    expect(purgeBody).not.toMatch(/delete\s+from\s+public\.sellers/i);
  });

  it("purga é service_role, exige marca prévia, Storage vazio e verifica na mesma transação", () => {
    expect(purgeBody).toContain("current_setting('role', true), '') <> 'service_role'");
    expect(purgeBody).toContain("connection_not_deleting");
    expect(purgeBody).toContain("storage_not_empty");
    expect(purgeBody).toContain("purge_verification_failed");
    expect(purgeBody).toContain("'already_deleted', true");
    expect(sql0039).toContain(
      "grant execute on function public.purge_whatsapp_connection_data(uuid, text) to service_role;",
    );
    expect(sql0039).not.toContain(
      "grant execute on function public.purge_whatsapp_connection_data(uuid, text) to authenticated",
    );
  });

  it("listagem de mídia fica restrita ao prefixo <uuid>/ da conexão em exclusão", () => {
    expect(mediaBody).toContain("o.bucket_id = 'whatsapp-media'");
    expect(mediaBody).toContain("p_connection_id::text || '/'");
    expect(mediaBody).toContain("connection_not_deleting");
  });

  it("marca de exclusão bloqueia reativação, ingestão e envios", () => {
    expect(sql0039).toContain("raise exception 'connection_deleting' using errcode = '55000'");
    expect(sql0039).toContain("raise exception 'purge_request_required' using errcode = '42501'");
    for (const trigger of [
      "conversations_connection_not_deleting",
      "messages_connection_not_deleting",
      "outbound_text_requests_connection_not_deleting",
      "outbound_media_requests_connection_not_deleting",
    ]) {
      expect(sql0039).toContain(`create trigger ${trigger}`);
    }
    expect(sendBody).toContain("raise exception 'connection_deleting'");
    expect(targetBody).toContain("raise exception 'connection_deleting'");
  });

  it("recria as RPCs de envio sem perder a autorização de tenant e admin", () => {
    for (const body of [sendBody, targetBody]) {
      expect(body).toContain("if auth.uid() is null then");
      expect(body).toContain("private.current_org_id()");
      expect(body).toContain("'admin'");
      expect(body).toContain("raise exception 'conversation_not_found' using errcode = '22023'");
    }
  });

  it("restauração no boot ignora conexões com exclusão pendente e mantém o contrato", () => {
    expect(listBody).toContain("wc.deletion_requested_at is null");
    expect(listBody).toContain("s.active = true");
    expect(listBody).toContain("connection_id uuid");
    expect(listBody).toContain("account_type text");
    expect(listBody).toContain("current_setting('role', true), '') <> 'service_role'");
  });

  it("auditoria da purga não guarda telefone nem conteúdo e é visível só ao admin da org", () => {
    const table = sql0039.slice(
      sql0039.indexOf("create table if not exists public.whatsapp_connection_purges"),
      sql0039.indexOf("alter table public.whatsapp_connection_purges enable row level security"),
    );
    expect(table).not.toMatch(/phone|content|media_storage_path/i);
    expect(table).not.toMatch(/references\s+public\.whatsapp_connections/i);
    expect(sql0039).toContain("organization_id = private.current_org_id()");
  });
});

describe("0040 — provisionamento pós-confirmação de e-mail, convites, aceites legais e rate limit atômico", () => {
  const sql0040 = readMigration("0040_email_auth_provisioning_and_consents.sql");
  const provisionBody = functionBody(
    sql0040,
    "create or replace function private.provision_confirmed_user(",
  );
  const rateLimitBody = functionBody(
    sql0040,
    "create or replace function public.consume_auth_rate_limit(",
  );
  const recordConsentBody = functionBody(
    sql0040,
    "create or replace function public.record_legal_acceptance(",
  );

  it("bloqueia criação de organização/perfil antes de email_confirmed_at e exige aceites jurídicos vigentes (inclusive em convites)", () => {
    expect(sql0040).toContain("add column if not exists owner_user_id uuid references auth.users");
    expect(provisionBody).toContain("email_confirmed_at");
    expect(provisionBody).toContain("'email_not_confirmed'");
    expect(provisionBody).toContain("private.extract_validated_signup_consents(v_meta)");
    expect(provisionBody).toContain("'legal_consent_required'");
    expect(provisionBody).toContain("'invalid_legal_document_version'");
    expect(provisionBody).toContain("insert into public.organizations (name, slug, owner_user_id)");
    expect(provisionBody).toContain("'admin'");
    expect(sql0040).toContain("after insert or update of email_confirmed_at on auth.users");
  });

  it("protege imutabilidade de role/organization_id em profiles, catálogo de versões vigentes e imutabilidade de legal_acceptances", () => {
    expect(sql0040).toContain("create trigger profiles_immutable_identity");
    expect(sql0040).toContain("create table if not exists private.legal_document_versions");
    expect(sql0040).toContain("revoke all on table private.legal_document_versions from public, anon, authenticated, service_role;");
    expect(sql0040).toContain("create trigger legal_acceptances_immutable");
    expect(recordConsentBody).toContain("private.is_current_legal_document_version(p_document_type, v_version)");
    expect(recordConsentBody).toContain("'invalid_legal_document_version'");
    expect(sql0040).toContain("alter table public.organization_invitations enable row level security;");
    expect(sql0040).toContain("revoke all on table public.organization_invitations from public, anon, authenticated;");
    expect(sql0040).not.toMatch(/grant\s+select\s*\([^)]*token_hash/i);
    expect(sql0040).toContain("alter table public.legal_acceptances enable row level security;");
    expect(sql0040).toContain("revoke all on table public.legal_acceptances from public, anon, authenticated, service_role;");
    expect(sql0040).toContain("grant execute on function public.provision_authenticated_account(text, text, text) to authenticated;");
    expect(sql0040).toContain("grant execute on function public.record_legal_acceptance(text, text, text, uuid, jsonb) to authenticated;");
  });

  it("restringe public.consume_auth_rate_limit exclusivamente a service_role, sem bucket global compartilhado e com advisory lock", () => {
    expect(sql0040).toContain("create table if not exists private.auth_rate_limits");
    expect(sql0040).toContain("check (bucket_key ~ '^(email|ip):[0-9a-f]{64}$')");
    expect(sql0040).not.toContain("ip_unverified");
    expect(sql0040).toContain("revoke all on table private.auth_rate_limits from public, anon, authenticated, service_role;");
    expect(sql0040).toContain("revoke all on function public.consume_auth_rate_limit(text, text) from public, anon, authenticated;");
    expect(sql0040).toContain("grant execute on function public.consume_auth_rate_limit(text, text) to service_role;");
    expect(sql0040).not.toMatch(/grant\s+execute\s+on\s+function\s+public\.consume_auth_rate_limit[^;]*(anon|authenticated)/i);
    expect(rateLimitBody).toContain("coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role'");
    expect(rateLimitBody).toContain("pg_advisory_xact_lock");
    expect(rateLimitBody).toContain("'email_cooldown'");
    expect(rateLimitBody).toContain("'email_window'");
    expect(rateLimitBody).toContain("'ip_window'");
  });
});


const sql0041 = readMigration("0041_organization_account_deletion.sql");

describe("0041 — exclusão integral e retomável de organização", () => {
  it("limita a solicitação integral ao service_role e revalida admin + slug no banco", () => {
    const body = functionBody(sql0041, "create or replace function public.request_organization_deletion(");
    expect(body).toContain("coalesce(current_setting('role', true), '') <> 'service_role'");
    expect(body).toContain("v_org.owner_user_id is distinct from p_requested_by");
    expect(body).toContain("v_org.slug is distinct from btrim(p_expected_slug)");
    expect(sql0041).toContain("grant execute on function public.request_organization_deletion(uuid, text) to service_role;");
    expect(sql0041).toContain("revoke all on function public.request_organization_deletion(uuid, text) from public, anon, authenticated;");
  });

  it("preserva a conexão principal nos fluxos normais e só a libera após marcar a organização", () => {
    const protect = functionBody(sql0041, "create or replace function public.protect_whatsapp_primary_connection(");
    expect(protect).toContain("deletion_requested_at is not null");
    expect(protect).toContain("delete from private.whatsapp_purge_protected_connections");
    expect(sql0041).toContain("private.organization_deletion_authorizations");
    expect(sql0041).toContain("a.txid = txid_current()");
  });

  it("bloqueia referências cruzadas e mantém um job retomável para remover todos os usuários Auth", () => {
    expect(sql0041).toContain("cross_tenant_conversations");
    expect(sql0041).toContain("cross_tenant_message_reference");
    expect(sql0041).toContain("cross_tenant_related_record");
    expect(sql0041).toContain("guard_organization_not_deleting");
    expect(functionBody(sql0041, "create or replace function private.guard_organization_not_deleting()")).toContain("for share");
    expect(functionBody(sql0041, "create or replace function private.guard_organization_not_deleting()")).toContain("organization_deletion_authorizations");
    expect(sql0041).toContain("organization_deletion_jobs_one_active");
    expect(sql0041).toContain("member_user_ids uuid[]");
    expect(sql0041).toContain("remaining_user_ids uuid[]");
    expect(sql0041).toContain("'owner_cleanup_pending'");
  });

  it("permite ignorar bloqueios internos somente durante a exclusão integral do tenant", () => {
    const body = functionBody(sql0041, "create or replace function public.purge_whatsapp_connection_data(");
    expect(body).toContain("v_organization_deleting");
    expect(body).toContain("b in ('cross_tenant_conversations', 'cross_tenant_message_reference')");
    expect(body).toContain("m.origin_connection_id = v_row.id");
    expect(body).toContain("storage_not_empty");
  });
});


const sql0043 = readMigration("0043_whatsapp_connection_display_name.sql");
const renameConnectionBody = functionBody(
  sql0043,
  "create or replace function public.rename_whatsapp_connection(",
);

describe("0043 — nome visual de conexão WhatsApp", () => {
  it("adiciona somente um rótulo opcional e limitado, sem alterar a identidade da conexão", () => {
    expect(sql0043).toContain("add column if not exists display_name text");
    expect(sql0043).toContain("char_length(display_name) between 1 and 80");
    expect(sql0043).not.toMatch(/alter column id|rename column id|phone_number\s*=/i);
  });

  it("permite renomear somente conexão da organização do admin autenticado", () => {
    expect(renameConnectionBody).toContain("auth.uid() is null");
    expect(renameConnectionBody).toContain("v_role is distinct from 'admin'");
    expect(renameConnectionBody).toContain("wc.organization_id = v_org");
    expect(renameConnectionBody).toContain("wc.id = p_connection_id");
    expect(renameConnectionBody).toContain("for update");
    expect(renameConnectionBody).toContain("connection_deleting");
  });

  it("mantém a RPC restrita a authenticated e não concede acesso amplo à tabela", () => {
    expect(sql0043).toContain(
      "revoke all on function public.rename_whatsapp_connection(uuid, text) from public, anon, authenticated;",
    );
    expect(sql0043).toContain(
      "grant execute on function public.rename_whatsapp_connection(uuid, text) to authenticated;",
    );
    expect(sql0043).not.toMatch(/grant\s+update\s+on\s+table\s+public\.whatsapp_connections/i);
  });
});


const sql0046 = readMigration("0046_fix_legal_acceptance_uniqueness_for_connection_purge.sql");

describe("0046 — unicidade correta dos aceites após excluir conexão WhatsApp", () => {
  it("mantém unicidade para aceites de conta e permite histórico de consentimento por conexão", () => {
    expect(sql0046).toContain("drop index if exists public.legal_acceptances_account_doc_uidx");
    expect(sql0046).toContain("document_type in ('terms_of_use', 'privacy_policy')");
    expect(sql0046).not.toMatch(/where whatsapp_connection_id is null\s*;/i);
    expect(sql0046).toContain("WhatsApp consents remain independently auditable");
    expect(sql0046).toContain("create or replace function public.record_legal_acceptance(");
    expect(sql0046).toContain("and document_type in ('terms_of_use', 'privacy_policy')");
    expect(sql0046).not.toContain("where whatsapp_connection_id is null
    do nothing");
  });
});
