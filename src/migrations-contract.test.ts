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

// =====================================================================
// 0035 — Outbox transacional + fila durável de ingestão
// =====================================================================
const sql0035 = readMigration("0035_message_outbox_and_ingestion_queue.sql");

describe("0035 — message_outbox (máquina de estados do envio)", () => {
  it("cria a tabela com idempotência estrita por chave do operador", () => {
    expect(sql0035).toContain("create table if not exists public.message_outbox");
    expect(sql0035).toContain("idempotency_key      text not null");
    expect(sql0035).toContain("unique (idempotency_key)");
    expect(sql0035).toContain("external_message_id  text");
    expect(sql0035).toContain("attempts             integer not null default 0");
    expect(sql0035).toContain("last_error           text");
    expect(sql0035).toContain("next_attempt_at      timestamptz not null default now()");
    expect(sql0035).toContain("created_at           timestamptz not null default now()");
    expect(sql0035).toContain("updated_at           timestamptz not null default now()");
    expect(sql0035).toContain("jsonb_typeof(payload) = 'object'");
  });

  it("restringe o status aos seis estados projetados", () => {
    expect(sql0035).toContain(
      "status in ('pending', 'sent', 'persist_pending', 'completed', 'failed', 'ambiguous')",
    );
  });

  it("a máquina de estados nunca volta de completed/failed e proíbe reenvio automático", () => {
    expect(sql0035).toContain("private.outbox_transition_allowed");
    // ambiguous -> sent existe (o reconciliador pode CONFIRMAR reenviando
    // manualmente), mas completed/failed são terminais para transições
    // automáticas: o worker jamais recria um disparo a partir deles.
    expect(sql0035).toContain("when 'pending' then p_to in ('sent', 'failed', 'ambiguous')");
    expect(sql0035).toContain("when 'sent' then p_to in ('persist_pending', 'completed')");
    expect(sql0035).toContain("when 'persist_pending' then p_to in ('completed')");
    expect(sql0035).toContain("else false -- completed/failed are terminal");
  });

  it("advance_message_outbox aceita o merge de payload e descarta a assinatura antiga", () => {
    expect(sql0035).toContain("p_payload jsonb default null");
    expect(sql0035).toContain("jsonb_typeof(p_payload) is distinct from 'object'");
    expect(sql0035).toContain("drop function if exists public.advance_message_outbox(uuid, text[], text, text, text, integer)");
    expect(sql0035).toMatch(/message_outbox\.payload\s*\|\|\s*p_payload/);
  });

  it("claim e echo servem o reconciliador sem reenvio", () => {
    expect(sql0035).toContain("create or replace function public.claim_message_outbox");
    expect(sql0035).toContain("create or replace function public.find_outbound_send_echo");
    // O sweep cobre apenas estados não terminais.
    expect(sql0035).toContain(
      "where status in ('pending', 'sent', 'persist_pending', 'ambiguous')",
    );
  });

  it("tabelas com RLS ativado e sem grants diretos ao cliente", () => {
    expect(sql0035).toContain("alter table public.message_outbox enable row level security");
    expect(sql0035).toContain("alter table public.ingestion_queue enable row level security");
    expect(sql0035).toContain("revoke all on public.message_outbox from public, anon, authenticated");
    expect(sql0035).toContain("revoke all on public.ingestion_queue from public, anon, authenticated");
    // RPCs expostas somente ao service_role (contrato do whatsapp-service).
    expect(sql0035).toContain("grant execute on function public.register_message_outbox");
    expect(sql0035).toContain("grant execute on function public.advance_message_outbox");
    expect(sql0035).toContain("grant execute on function public.claim_message_outbox");
    expect(sql0035).toContain("grant execute on function public.find_outbound_send_echo");
  });
});

describe("0035 — ingestion_queue (durable staging / dead letter)", () => {
  it("idempotência estrita por (session_id, remote_jid, external_message_id)", () => {
    expect(sql0035).toContain("create table if not exists public.ingestion_queue");
    expect(sql0035).toContain("unique (session_id, remote_jid, external_message_id)");
    expect(sql0035).toContain(
      "status in ('pending', 'completed', 'discarded')",
    );
    expect(sql0035).toContain("source in ('live', 'history')");
    expect(sql0035).toContain("discard_reason");
  });

  it("RPCs de stage/finalize/list restritas ao service_role", () => {
    expect(sql0035).toContain("create or replace function public.stage_baileys_ingestion_retry");
    expect(sql0035).toContain("create or replace function public.finalize_baileys_ingestion_retry");
    expect(sql0035).toContain("create or replace function public.list_pending_baileys_ingestion_retries");
    expect(sql0035).toContain("grant execute on function public.stage_baileys_ingestion_retry");
    expect(sql0035).toContain("grant execute on function public.finalize_baileys_ingestion_retry");
    expect(sql0035).toContain("grant execute on function public.list_pending_baileys_ingestion_retries");
  });
});

// =====================================================================
// 0033 — resolução unificada de identidade (nomes, avatars, precedência)
// =====================================================================
const sql0036 = readMigration("0036_customer_identity_resolution.sql");

describe("0036 — sync_baileys_customer_profile", () => {
  it("nunca sobrescreve nome manual do administrador", () => {
    expect(sql0036).toContain("create or replace function public.sync_baileys_customer_profile");
    expect(sql0036).toContain("when customer.name_source = 'manual' then customer.name");
  });

  it("nunca apaga um avatar válido com NULL quando o lookup falha", () => {
    expect(sql0036).toContain("avatar_url = coalesce(v_avatar, customer.avatar_url)");
    expect(sql0036).toContain("v_avatar := nullif(p_avatar_url, '')");
    // Somente URLs oficiais whatsapp.net são aceitas como avatar.
    expect(sql0036).toContain("whatsapp\\.net");
  });
});

describe("0036 — ingest_baileys_message_v3 (identidade JID + @lid + E.164)", () => {
  it("recria a RPC de ingestão com resolução unificada de identidade", () => {
    expect(sql0036).toContain("create or replace function public.ingest_baileys_message_v3");
    expect(sql0036).toContain("@lid");
    // Nome manual intocável também no caminho de ingestão.
    expect(sql0036).toContain(
      "when existing_customer.name_source = 'manual' then existing_customer.name",
    );
  });
});

describe("0036 — preserva o diagnóstico invalid_message/22023 do hotfix 0034 (regressão)", () => {
  // A 0034 (hotfix de produção, merged na main) trocou o raise opaco por um
  // diagnóstico detalhado: v_reason + detail = {"reason": ...}. A 0036 recria a
  // MESMA assinatura ingest_baileys_message_v3, então, se não reabsorvesse esse
  // bloco, a ordem numérica a sobrescreveria e a produção voltaria ao erro
  // opaco invalid_message/22023 — exatamente o incidente que a 0034 corrigiu.
  // Este teste é a regressão estática dessa reversão acidental. A validação
  // comportamental (SQLSTATE + detail.reason por campo) roda no banco
  // descartável via supabase/rls-audit (ingestion-contract-audit da main).
  it("declara v_reason e monta o motivo sanitizado em vez do raise opaco", () => {
    expect(sql0036).toContain("v_reason text;");
    expect(sql0036).toContain("v_reason := case");
    expect(sql0036).toContain(
      "raise exception 'invalid_message' using errcode = '22023', detail = json_build_object('reason', v_reason)::text;",
    );
  });

  it("cobre os mesmos campos de validação do hotfix 0034", () => {
    for (const reason of [
      "invalid_connection_id",
      "invalid_external_message_id",
      "invalid_direction",
      "invalid_message_type",
      "invalid_sent_at",
      "invalid_source",
      "invalid_chat_type",
      "invalid_customer_phone",
      "invalid_chat_jid",
    ]) {
      expect(sql0036, `motivo ${reason} presente na 0036`).toContain(`then '${reason}'`);
    }
    // O hotfix 0034 também endureceu sent_at (rejeita timestamp não-finito).
    expect(sql0036).toContain("not isfinite(p_sent_at)");
  });

  it("não regride ao raise opaco sem detalhe", () => {
    // A forma exata do raise opaco (sem detail) não pode reaparecer na 0036.
    expect(sql0036).not.toContain(
      "raise exception 'invalid_message' using errcode = '22023';",
    );
  });

  it("mantém a identidade de cliente da 0036 além do diagnóstico", () => {
    // A reconciliação é aditiva: o diagnóstico da 0034 não pode ter displacado
    // a resolução de identidade (nome manual-first, @lid, E.164).
    expect(sql0036).toContain("v_customer_name text := nullif(left(trim(coalesce(p_customer_name, '')), 120), '');");
    expect(sql0036).toContain("sync_baileys_customer_profile");
    expect(sql0036).toContain("@lid");
  });
});

describe("0036 — conversation_summaries e Realtime de enriquecimento", () => {
  it("precedência do nome: manual → contato → pushName → telefone formatado", () => {
    expect(sql0036).toContain("create or replace view public.conversation_summaries");
    expect(sql0036).toContain("with (security_invoker = true)");
    expect(sql0036).toContain("coalesce(\n        nullif(btrim(cust.name), ''),");
    // Fallback final: telefone E.164 formatado, nunca string vazia.
    expect(sql0036).toContain("'Conversa WhatsApp'");
    expect(sql0036).toContain("as customer_name_source");
  });

  it("publica customers no Realtime para o worker assíncrono de avatars", () => {
    expect(sql0036).toContain("alter publication supabase_realtime add table public.customers");
  });
});

// =====================================================================
// 0037 — Autorização de envio com destino tipado (individual|group|broadcast)
// =====================================================================

const sql0037 = readMigration("0037_outbound_target_authorization.sql");
const sendBody0034 = functionBody(
  sql0037,
  "create or replace function public.send_outbound_target(",
);

describe("0037 — send_outbound_target com destino tipado", () => {
  it("é security definer com search_path fixo e repete as checagens da 0028", () => {
    expect(sendBody0034).toContain("security definer");
    expect(sendBody0034).toContain("set search_path = ''");
    expect(sendBody0034).toContain("if auth.uid() is null then");
    expect(sendBody0034).toContain("v_profile_role <> 'admin'");
    expect(sendBody0034).toContain("raise exception 'forbidden' using errcode = '42501'");
    expect(sendBody0034).toContain("c.organization_id = private.current_org_id()");
  });

  it("valida a conexão da conversa dentro da mesma organização", () => {
    expect(sendBody0034).toContain("from public.whatsapp_connections wc");
    expect(sendBody0034).toContain("wc.organization_id = v_org_id");
    expect(sendBody0034).toContain("raise exception 'conversation_not_found' using errcode = '22023'");
  });

  it("resolve o JID do próprio chat da conversa (fonte confiável)", () => {
    expect(sendBody0034).toContain("c.chat_type");
    expect(sendBody0034).toContain("c.chat_jid");
    expect(sendBody0034).toContain("c.chat_name");
    expect(sendBody0034).toContain("'target_jid', v_chat_jid");
    expect(sendBody0034).toContain("'chat_name'");
  });

  it("exige que o individual derive do telefone validado do cliente", () => {
    expect(sendBody0034).toContain("v_chat_type = 'direct'");
    expect(sendBody0034).toContain("cu.phone_number ~ '^\\+[1-9][0-9]{7,14}$'");
    expect(sendBody0034).toContain("raise exception 'customer_not_found' using errcode = '22023'");
    expect(sendBody0034).toContain("v_chat_jid <> ltrim(v_phone, '+') || '@s.whatsapp.net'");
    expect(sendBody0034).toContain("raise exception 'invalid_outbound_target' using errcode = '22023'");
  });

  it("usa os mesmos padrões de JID da ingestão e recusa status@broadcast", () => {
    expect(sendBody0034).toContain("v_chat_jid !~ '^[0-9-]+@g[.]us$'");
    expect(sendBody0034).toContain("v_chat_jid !~ '^[0-9-]+@broadcast$'");
    expect(sendBody0034).toContain("v_chat_jid = 'status@broadcast'");
  });

  it("não altera a 0028 (rollout seguro) e concede execução ao authenticated", () => {
    // A 0028 permanece intocada: instâncias antigas do serviço continuam
    // funcionando com send_outbound_message durante o rollout.
    expect(sql0037).not.toContain("send_outbound_message(");
    expect(sql0037).toContain(
      "revoke all on function public.send_outbound_target(uuid) from public, anon, authenticated;",
    );
    expect(sql0037).toContain(
      "grant execute on function public.send_outbound_target(uuid) to authenticated;",
    );
    expect(sql0037).toContain("notify pgrst, 'reload schema'");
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
