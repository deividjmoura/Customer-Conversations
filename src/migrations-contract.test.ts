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

describe("0039 — provisionamento pós-confirmação de e-mail, convites e aceites legais", () => {
  const sql0039 = readMigration("0039_email_auth_provisioning_and_consents.sql");
  const provisionBody = functionBody(
    sql0039,
    "create or replace function private.provision_confirmed_user(",
  );

  it("bloqueia criação de organização/perfil antes de email_confirmed_at e registra owner_user_id + admin", () => {
    expect(sql0039).toContain("add column if not exists owner_user_id uuid references auth.users");
    expect(provisionBody).toContain("email_confirmed_at");
    expect(provisionBody).toContain("'email_not_confirmed'");
    expect(provisionBody).toContain("insert into public.organizations (name, slug, owner_user_id)");
    expect(provisionBody).toContain("'admin'");
    expect(sql0039).toContain("after insert or update of email_confirmed_at on auth.users");
  });

  it("oculta token_hash de clientes e isola convites e aceites legais por RLS", () => {
    expect(sql0039).toContain("alter table public.organization_invitations enable row level security;");
    expect(sql0039).toContain("revoke all on table public.organization_invitations from public, anon, authenticated;");
    expect(sql0039).not.toMatch(/grant\s+select\s*\([^)]*token_hash/i);
    expect(sql0039).toContain("alter table public.legal_acceptances enable row level security;");
    expect(sql0039).toContain("revoke all on table public.legal_acceptances from public, anon, authenticated;");
    expect(sql0039).toContain("grant execute on function public.provision_authenticated_account(text, text, text) to authenticated;");
    expect(sql0039).toContain("grant execute on function public.record_legal_acceptance(text, text, text, uuid, jsonb) to authenticated;");
  });
});

