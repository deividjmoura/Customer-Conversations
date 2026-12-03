import { Client } from "pg";

const HOST = "127.0.0.1";
const PORT = 55432;
const USER = "user";
const DB = process.env.CC_AUDIT_DB ?? "cc_audit";

const F = JSON.parse(process.env.FIXTURE);

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  const mark = ok ? "PASS" : "FAIL";
  console.log(`[${mark}] ${name}${detail ? " :: " + detail : ""}`);
}

// Cliente que simula um usuário autenticado: assume o role authenticated e
// define claims via set_config (RLS é aplicado porque authenticated não tem
// bypassrls).
function authedClient(uid, role = "authenticated") {
  const c = new Client({ host: HOST, port: PORT, user: USER, database: DB });
  return c.connect()
    .then(() => c.query("set role authenticated"))
    .then(() => {
      const claims = JSON.stringify({ uid, role, email: `${uid}@x` });
      return c.query(`select set_config('request.jwt.claims', $1, false)`, [claims]);
    })
    .then(() => c);
}

// Cliente service_role: role aplicada via SET ROLE service_role.
function serviceClient() {
  const c = new Client({ host: HOST, port: PORT, user: USER, database: DB });
  return c.connect().then(() => c.query("set role service_role")).then(() => c);
}

async function expectError(promise, name, expectCode) {
  try {
    await promise;
    check(name, false, "era esperado erro, mas a operação succeedeu");
  } catch (e) {
    const code = e.code;
    if (expectCode && code !== expectCode) {
      check(name, false, `erro inesperado: code=${code} msg=${e.message.split("\n")[0]}`);
    } else {
      check(name, true, `erro esperado code=${code}`);
    }
  }
}

async function main() {
  // ===== Leia própria org (tenant A) =====
  let c = await authedClient(F.uidA);
  {
    const r = await c.query("select * from conversations where id = $1", [F.convA]);
    check("A: lê conversa própria", r.rowCount === 1);
    const r2 = await c.query("select * from conversations where id = $1", [F.convB]);
    check("A: não lê conversa de outro tenant", r2.rowCount === 0, "retornou 0 linhas (RLS bloqueou)");
  }
  await c.end();

  // ===== Tenant A não lê clientes/conexões de tenant B =====
  c = await authedClient(F.uidA);
  {
    const rc = await c.query("select * from customers where id = $1", [F.custB]);
    check("A: não lê cliente de outro tenant", rc.rowCount === 0);
    const rw = await c.query("select * from whatsapp_connections where id = $1", [F.connB]);
    check("A: não lê conexão de outro tenant", rw.rowCount === 0);
    const rn = await c.query("select * from customer_notes where id = $1", [F.noteB]);
    check("A: não lê nota de outro tenant", rn.rowCount === 0);
  }
  await c.end();

  // ===== Tenant A não atualiza/exclui recursos de tenant B =====
  c = await authedClient(F.uidA);
  {
    // UPDATE cross-tenant: RLS bloqueia (permission denied ou 0 linhas).
    let blocked = false;
    try {
      const r = await c.query("update customers set name='hijack' where id = $1", [F.custB]);
      blocked = r.rowCount === 0;
    } catch {
      blocked = true;
    }
    check("A: não atualiza cliente de outro tenant", blocked);
    // O DELETE cross-tenant no-ops silenciosamente (RLS): a linha deve permanecer.
    await c.query("delete from customer_notes where id = $1", [F.noteB]).catch(() => {});
    // Verifica a preservação via superuser (bypassrls, enxerga todas as linhas).
    const su = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await su.connect();
    const after = await su.query("select id from customer_notes where id = $1", [F.noteB]);
    await su.end();
    check("A: não exclui nota de outro tenant (linha preservada)", after.rowCount === 1, "RLS no-op preserva a nota B");
  }
  await c.end();

  // ===== UUID tampering: tentar inserir mensagem em conversa de outro tenant =====
  c = await authedClient(F.uidA);
  {
    await expectError(
      c.query(
        "insert into messages (organization_id, conversation_id, external_message_id, direction, message_type, content, sender_name, sent_at, source) values ($1,$2,'ext-x','inbound','text','invasão','X',now(),'live')",
        [F.orgB, F.convB],
      ),
      "A: não insere mensagem na conversa de outro tenant",
    );
    const cnt = await c.query("select count(*)::int as n from messages where conversation_id = $1", [F.convB]);
    check("A: nenhuma mensagem foi inserida na conversa B", cnt.rows[0].n === 0);
  }
  await c.end();

  // ===== RPCs: list_conversation_messages de outro tenant =====
  c = await authedClient(F.uidA);
  {
    await expectError(
      c.query("select * from list_conversation_messages($1, 10)", [F.convB]),
      "A: RPC list_conversation_messages não lê conversa de outro tenant",
    );
    const own = await c.query("select * from list_conversation_messages($1, 10)", [F.convA]);
    check("A: RPC list_conversation_messages lê própria conversa", own.rowCount >= 1);
  }
  await c.end();

  // ===== RPCs: record_admin_access em conversa de outro tenant =====
  // Fire-and-forget: não lança erro, mas não insere registro para outra org.
  c = await authedClient(F.uidA);
  {
    await c.query("select * from record_admin_access($1,'view')", [F.convB]).catch(() => {});
    const inserted = await c.query("select count(*)::int as n from admin_conversation_access where conversation_id = $1", [F.convB]);
    check("A: RPC record_admin_access não registra acesso em conversa de outro tenant", inserted.rows[0].n === 0);
  }
  await c.end();

  // ===== RPCs: mark_conversation_read em conversa de outro tenant =====
  c = await authedClient(F.uidA);
  {
    await expectError(
      c.query("select * from mark_conversation_read($1)", [F.convB]),
      "A: RPC mark_conversation_read não altera conversa de outro tenant",
    );
  }
  await c.end();

  // ===== RPCs: update_conversation_workflow em conversa de outro tenant =====
  c = await authedClient(F.uidA);
  {
    await expectError(
      c.query("select * from update_conversation_workflow($1,'closed')", [F.convB]),
      "A: RPC update_conversation_workflow não altera conversa de outro tenant",
    );
  }
  await c.end();

  // ===== RPCs: create_customer_note / delete / update em conversa de outro tenant =====
  c = await authedClient(F.uidA);
  {
    await expectError(
      c.query("select * from create_customer_note($1,'invasão')", [F.convB]),
      "A: RPC create_customer_note não cria nota em conversa de outro tenant",
    );
    await expectError(
      c.query("select * from delete_customer_note($1,$2)", [F.convB, F.noteB]),
      "A: RPC delete_customer_note não exclui nota de outro tenant",
    );
    await expectError(
      c.query("select * from update_customer_note($1,$2,'x')", [F.convB, F.noteB]),
      "A: RPC update_customer_note não altera nota de outro tenant",
    );
    await expectError(
      c.query("select * from list_customer_notes($1)", [F.convB]),
      "A: RPC list_customer_notes não lê notas de outro tenant",
    );
  }
  await c.end();

  // ===== RPCs privilegiados do Baileys service (service_role) =====
  let sc = await serviceClient();
  {
    // list_baileys_connections: deve retornar as conexões ativas de ambos os tenants (service_role é global por design).
    const r = await sc.query("select * from list_baileys_connections()");
    const ids = r.rows.map((x) => x.connection_id);
    check("service: list_baileys_connections retorna conexões ativas", ids.includes(F.connA) && ids.includes(F.connB));
    // Deve excluir a conexão de vendedor inativo (0027): sellerAInactive não deve aparecer.
    check("service: list_baileys_connections exclui vendedores inativos", !ids.some((id) => id === F.sellerAInactive));

    // get_baileys_connection_identity: service_role pode; mas vamos confirmar o RPC rejeita role não-service.
    const ident = await sc.query("select * from get_baileys_connection_identity($1)", [F.connA]);
    check("service: get_baileys_connection_identity funciona", ident.rowCount >= 1);

    // ingest_baileys_message_v2: service_role ingere com conexão de tenant A.
    const ing = await sc.query(
      "select * from ingest_baileys_message_v2($1,'ext-a2','inbound','text','Olá A2','+554791111111','Cliente A','Cliente',now(),null,null,null,'live')",
      [F.connA],
    );
    check("service: ingest_baileys_message_v2 ingere mensagem", ing.rowCount >= 1, `returning id=${ing.rows[0]?.id}`);

    // A customer first created from an inbound WhatsApp pushName must be
    // classified as WhatsApp metadata, not as a manual CRM label.
    await sc.query(
      "select ingest_baileys_message_v2($1,'ext-a-new-customer','inbound','text','Olá','+554791333333','Nome recebido do WhatsApp','Nome recebido do WhatsApp',now(),null,null,null,'live')",
      [F.connA],
    );

    // Contact-name sync is strictly scoped to the connection's organization
    // and only updates customers already linked to that WhatsApp connection.
    const contactSync = await sc.query(
      "select sync_baileys_contact_names($1,$2::jsonb) as updated",
      [
        F.connA,
        JSON.stringify([
          { phone_number: "+554791111111", display_name: "Nome WhatsApp A" },
          { phone_number: "+554792222222", display_name: "Tentativa de alterar tenant B" },
        ]),
      ],
    );
    // The test DB owner reads fixture rows directly; service_role is intentionally
    // not granted direct SELECT/UPDATE on customers and must use only the RPC.
    const auditReader = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await auditReader.connect();
    const syncedCustomerA = await auditReader.query(
      "select name, name_source from customers where id = $1",
      [F.custA],
    );
    const ingestedCustomer = await auditReader.query(
      "select name, name_source from customers where organization_id = $1 and phone_number = '+554791333333'",
      [F.orgA],
    );
    check(
      "service: ingestão inicial do WhatsApp classifica nome como whatsapp",
      ingestedCustomer.rows[0]?.name === "Nome recebido do WhatsApp" &&
        ingestedCustomer.rows[0]?.name_source === "whatsapp",
    );
    const untouchedCustomerB = await auditReader.query(
      "select name from customers where id = $1",
      [F.custB],
    );
    check(
      "service: sync_baileys_contact_names atualiza apenas o contato da conexão A",
      contactSync.rows[0]?.updated === 1 &&
        syncedCustomerA.rows[0]?.name === "Nome WhatsApp A" &&
        syncedCustomerA.rows[0]?.name_source === "whatsapp" &&
        untouchedCustomerB.rows[0]?.name === "Customer B",
    );

    // The browser role intentionally has no direct table write grants.
    // Exercise the trigger using the audit DB owner with a non-service role
    // context, which is the behavior expected from a CRM-side write path.
    const manualUpdate = await auditReader.query(
      "update customers set name = 'Nome manual do CRM' where id = $1 returning name_source",
      [F.custA],
    );
    check(
      "non-service writer: edição CRM marca origem manual",
      manualUpdate.rows[0]?.name_source === "manual",
    );
    const manualInsert = await auditReader.query(
      "insert into customers (organization_id, name, phone_number) values ($1,'Contato criado pelo CRM','+554791555555') returning name_source",
      [F.orgA],
    );
    check(
      "non-service writer: novo contato CRM começa como manual",
      manualInsert.rows[0]?.name_source === "manual",
    );
    const manualSync = await sc.query(
      "select sync_baileys_contact_names($1,$2::jsonb) as updated",
      [F.connA, JSON.stringify([{ phone_number: "+554791111111", display_name: "Novo push name" }])],
    );
    const manualCustomer = await auditReader.query(
      "select name, name_source from customers where id = $1",
      [F.custA],
    );
    check(
      "service: sync_baileys_contact_names preserva nome manual do CRM",
      manualSync.rows[0]?.updated === 0 &&
        manualCustomer.rows[0]?.name === "Nome manual do CRM" &&
        manualCustomer.rows[0]?.name_source === "manual",
    );
    await auditReader.end();

    // set_baileys_connection_status: service_role altera status.
    const st = await sc.query("select * from set_baileys_connection_status($1,'disconnected')", [F.connA]);
    check("service: set_baileys_connection_status funciona", st.rowCount >= 1);

    // record_admin_access é chamada pelo app com usuário autenticado (não pelo
    // serviço). Confirmamos que o service_role não tem EXECUTE nela.
    const raDenied = await sc.query("select * from record_admin_access($1,'view')", [F.convA]).catch((e) => e);
    check("service: record_admin_access não está concedido ao service_role", raDenied instanceof Error && raDenied.code === "42501", raDenied instanceof Error ? "42501" : "concedido incorretamente");
  }
  await sc.end();

  // ===== RPCs privilegiados rejeitam role não-service =====
  c = await authedClient(F.uidA, "authenticated");
  {
    await expectError(
      c.query("select * from list_baileys_connections()"),
      "authenticated: list_baileys_connections rejeita (não é service_role)",
      "42501",
    );
    await expectError(
      c.query("select * from get_baileys_connection_identity($1)", [F.connA]),
      "authenticated: get_baileys_connection_identity rejeita",
      "42501",
    );
    await expectError(
      c.query("select * from set_baileys_connection_status($1,'connected')", [F.connA]),
      "authenticated: set_baileys_connection_status rejeita",
      "42501",
    );
    await expectError(
      c.query(
        "select * from ingest_baileys_message_v2($1,'ext-x','inbound','text','x','+554791111111','n','n',now(),null,null,null,'live')",
        [F.connA],
      ),
      "authenticated: ingest_baileys_message_v2 rejeita",
      "42501",
    );
    await expectError(
      c.query(
        "select sync_baileys_contact_names($1,$2::jsonb)",
        [F.connA, JSON.stringify([{ phone_number: "+554791111111", display_name: "Tentativa não autorizada" }])],
      ),
      "authenticated: sync_baileys_contact_names rejeita",
      "42501",
    );
  }
  await c.end();

  // ===== RLS: anon não pode escrever =====
  {
    const ac = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await ac.connect();
    await ac.query("set role anon");
    await expectError(
      ac.query("insert into conversation_tags (organization_id, name, color) values ($1,'x','rose')", [F.orgA]),
      "anon: não insere tag",
    );
    await ac.end();
  }

  // ===== Ingestão de grupos: tenant, participante, idempotência e status =====
  c = await serviceClient();
  {
    const args = [
      F.connA,
      "audit-group-message-1",
      "inbound",
      "text",
      "Mensagem de grupo",
      null,
      null,
      "Ana",
      new Date().toISOString(),
      null,
      null,
      null,
      "live",
      "120363012345678901@g.us",
      "group",
      "Grupo A",
      "554791111111@s.whatsapp.net",
    ];
    const inserted = await c.query(
      "select public.ingest_baileys_message_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as result",
      args,
    );
    const first = inserted.rows[0].result;
    check("service_role: ingere grupo sem criar customer/telefone", first?.conversation_id && first?.message_id);
    // O papel service_role tem EXECUTE na RPC, mas o shim de CI não replica
    // todos os GRANTs implícitos do projeto. Leia o resultado via superuser.
    const su = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await su.connect();
    const directArgs = [
      F.connA,
      "audit-direct-message-1",
      "inbound",
      "text",
      "Mensagem direta",
      "+554791111111",
      "Cliente A",
      "Cliente A",
      new Date().toISOString(),
      null,
      null,
      null,
      "live",
      null,
      "direct",
      null,
      "554791111111@s.whatsapp.net",
    ];
    const directResult = await c.query(
      "select public.ingest_baileys_message_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as result",
      directArgs,
    );
    check(
      "RPC v3 reutiliza conversa direta já existente pelo JID canônico",
      directResult.rows[0].result?.conversation_id === F.convA,
    );
    const directCount = await su.query(
      "select count(*)::int as n from public.conversations where whatsapp_connection_id = $1 and chat_jid = '554791111111@s.whatsapp.net'",
      [F.connA],
    );
    check("ingestão direta não duplica conversa existente", directCount.rows[0].n === 1);
    const directRow = await su.query(
      "select customer_id, chat_name from public.conversations where id = $1",
      [F.convA],
    );
    check("chat direto usa o nome do cadastro, sem congelar chat_name", directRow.rows[0].chat_name === null);
    await su.query("update public.customers set name = 'Nome atualizado' where id = $1", [directRow.rows[0].customer_id]);
    const directSummary = await su.query(
      "select customer_name from public.conversation_summaries where id = $1",
      [F.convA],
    );
    check("nome atualizado do contato continua refletindo no título da conversa", directSummary.rows[0].customer_name === "Nome atualizado");


    const conversation = await su.query(
      "select organization_id, customer_id, chat_type, chat_jid, chat_name from public.conversations where id = $1",
      [first.conversation_id],
    );
    check(
      "grupo fica associado à organização e JID corretos sem customer_id",
      conversation.rowCount === 1
        && conversation.rows[0].organization_id === F.orgA
        && conversation.rows[0].customer_id === null
        && conversation.rows[0].chat_type === "group"
        && conversation.rows[0].chat_jid === "120363012345678901@g.us"
        && conversation.rows[0].chat_name === "Grupo A",
    );
    const message = await su.query(
      "select sender_jid, sender_name from public.messages where id = $1",
      [first.message_id],
    );
    check(
      "mensagem de grupo preserva participante remetente",
      message.rowCount === 1
        && message.rows[0].sender_jid === "554791111111@s.whatsapp.net"
        && message.rows[0].sender_name === "Ana",
    );
    const duplicate = await c.query(
      "select public.ingest_baileys_message_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as result",
      args,
    );
    check("ingestão de grupo é idempotente", duplicate.rows[0].result?.deduplicated === true);
    await expectError(
      c.query(
        "select public.ingest_baileys_message_v3($1,'audit-status-1','inbound','text','status',null,null,null,now(),null,null,null,'live','status@broadcast','broadcast','Status',null)",
        [F.connA],
      ),
      "status@broadcast é rejeitado como conversa",
      "22023",
    );
    await su.end();
  }
  await c.end();

  // ===== A2: RPC de envio com escopo (send_outbound_message) =====
  c = await authedClient(F.uidA);
  {
    const own = await c.query("select * from send_outbound_message($1)", [F.convA]);
    const row = own.rows[0]?.send_outbound_message;
    check("A: send_outbound_message libera conversa própria", row && row.connection_id === F.connA && typeof row.phone === "string", `connection_id=${row?.connection_id}`);
    await expectError(
      c.query("select * from send_outbound_message($1)", [F.convB]),
      "A: send_outbound_message rejeita conversa de outro tenant",
      "22023",
    );
    await expectError(
      c.query("select * from send_outbound_message($1)", [F.convAWithForeignConnection]),
      "A: send_outbound_message rejeita conexão vinculada a outro tenant",
      "22023",
    );
  }
  await c.end();

  // ===== current_org_id helper =====
  c = await authedClient(F.uidA);
  {
    const r = await c.query("select private.current_org_id() as org");
    check("A: private.current_org_id() retorna org A", r.rows[0].org === F.orgA, `org=${r.rows[0].org}`);
  }
  await c.end();
  c = await authedClient(F.uidB);
  {
    const r = await c.query("select private.current_org_id() as org");
    check("B: private.current_org_id() retorna org B", r.rows[0].org === F.orgB, `org=${r.rows[0].org}`);
  }
  await c.end();

  // ===== Quick replies e tags cross-tenant =====
  c = await authedClient(F.uidA);
  {
    const r = await c.query("select * from quick_replies where id = $1", [F.qrB]);
    check("A: não lê quick reply de outro tenant", r.rowCount === 0);
    const r2 = await c.query("select * from conversation_tags where id = $1", [F.tagB]);
    check("A: não lê tag de outro tenant", r2.rowCount === 0);
    await c.query("delete from quick_replies where id = $1", [F.qrB]).catch(() => {});
    const su = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await su.connect();
    const qrAfter = await su.query("select id from quick_replies where id = $1", [F.qrB]);
    await su.end();
    check("A: não exclui quick reply de outro tenant (linha preservada)", qrAfter.rowCount === 1, "RLS no-op preserva o quick reply B");
    await c.query("delete from conversation_tags where id = $1", [F.tagB]).catch(() => {});
    const su2 = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await su2.connect();
    const tagAfter = await su2.query("select id from conversation_tags where id = $1", [F.tagB]);
    await su2.end();
    check("A: não exclui tag de outro tenant (linha preservada)", tagAfter.rowCount === 1, "RLS no-op preserva a tag B");
  }
  await c.end();

  // ===== 0032 & 0033: Documentos v2 com chat_jid, idempotência outbound e encaminhamento (#62 + #61) =====
  {
    const su = new Client({ host: HOST, port: PORT, user: USER, database: DB });
    await su.connect();
    const sc2 = await serviceClient();
    const clientA = await authedClient(F.uidA);

    // 1. authenticated não pode chamar RPCs service_role de 0032 e 0033
    await expectError(
      clientA.query(
        "select public.claim_whatsapp_outbound_media_request($1, gen_random_uuid(), repeat('a', 64))",
        [F.connA],
      ),
      "authenticated: claim_whatsapp_outbound_media_request rejeita",
      "42501",
    );
    await expectError(
      clientA.query("select * from public.list_orphaned_whatsapp_media(10)"),
      "authenticated: list_orphaned_whatsapp_media rejeita",
      "42501",
    );
    await expectError(
      clientA.query(
        "select public.claim_whatsapp_outbound_text_request($1, gen_random_uuid(), repeat('b', 64))",
        [F.connA],
      ),
      "authenticated: claim_whatsapp_outbound_text_request rejeita",
      "42501",
    );
    await expectError(
      clientA.query(
        "select public.mark_baileys_message_forwarded($1, '554791111111@s.whatsapp.net', 'ext-a1', null)",
        [F.connA],
      ),
      "authenticated: mark_baileys_message_forwarded rejeita",
      "42501",
    );

    // 2. Ingestão de documentos com mesmo external_message_id em chat direto e grupo:
    //    attach_baileys_message_media_v2 deve isolar por chat_jid e aceitar message_type = 'document'.
    const directDoc = await sc2.query(
      "select public.ingest_baileys_message_v3($1,'shared-doc-id','inbound','document','Proposta','+554791111111','Cliente A','Cliente A',now(),'application/pdf','proposta.pdf',1024,'live','554791111111@s.whatsapp.net','direct',null,'554791111111@s.whatsapp.net') as result",
      [F.connA],
    );
    const groupDoc = await sc2.query(
      "select public.ingest_baileys_message_v3($1,'shared-doc-id','inbound','document',null,null,null,'Ana',now(),'application/pdf','ata.pdf',2048,'live','120363012345678901@g.us','group','Grupo A','554791111111@s.whatsapp.net') as result",
      [F.connA],
    );
    const directDocMsgId = directDoc.rows[0].result?.message_id;
    const groupDocMsgId = groupDoc.rows[0].result?.message_id;
    const groupConvId = groupDoc.rows[0].result?.conversation_id;

    const pendingDirectDoc = await su.query(
      "select media_download_status from public.messages where id = $1",
      [directDocMsgId],
    );
    check(
      "0032: trigger marca documento recém-ingerido como pending",
      pendingDirectDoc.rows[0]?.media_download_status === "pending",
    );

    const directDocPath = `${F.connA}/direct-shared-doc.pdf`;
    await sc2.query(
      "select public.attach_baileys_message_media_v2($1,'shared-doc-id',$2,'application/pdf','proposta.pdf',1024,false,'ready','554791111111@s.whatsapp.net')",
      [F.connA, directDocPath],
    );
    const afterAttachDirect = await su.query(
      "select media_download_status, media_storage_path from public.messages where id = $1",
      [directDocMsgId],
    );
    const afterAttachGroup = await su.query(
      "select media_download_status, media_storage_path from public.messages where id = $1",
      [groupDocMsgId],
    );
    check(
      "0032: attach_baileys_message_media_v2 associa documento apenas ao chat_jid alvo",
      afterAttachDirect.rows[0]?.media_download_status === "ready"
        && afterAttachDirect.rows[0]?.media_storage_path === directDocPath
        && afterAttachGroup.rows[0]?.media_download_status === "pending"
        && afterAttachGroup.rows[0]?.media_storage_path === null,
    );

    // 3. Idempotência outbound de mídia + limpeza de órfãos (0032)
    const mediaReqId = "b1e2a3c4-d5f6-4789-8123-456789abcdef";
    const claim1 = (await sc2.query(
      "select public.claim_whatsapp_outbound_media_request($1,$2,repeat('c',64)) as res",
      [F.connA, mediaReqId],
    )).rows[0].res;
    const claim2Mismatch = (await sc2.query(
      "select public.claim_whatsapp_outbound_media_request($1,$2,repeat('d',64)) as res",
      [F.connA, mediaReqId],
    )).rows[0].res;
    await sc2.query(
      "select public.complete_whatsapp_outbound_media_request($1,$2,'ext-media-sent-1',true)",
      [F.connA, mediaReqId],
    );
    const claim3Duplicate = (await sc2.query(
      "select public.claim_whatsapp_outbound_media_request($1,$2,repeat('c',64)) as res",
      [F.connA, mediaReqId],
    )).rows[0].res;
    check(
      "0032: idempotência de mídia reivindica uma vez, detecta mismatch e devolve envio concluído",
      claim1?.claimed === true
        && claim2Mismatch?.claimed === false
        && claim2Mismatch?.payloadMismatch === true
        && claim3Duplicate?.status === "sent"
        && claim3Duplicate?.messageId === "ext-media-sent-1"
        && claim3Duplicate?.mediaStored === true,
    );

    await su.query(
      "insert into storage.objects (bucket_id, name, created_at) values ('whatsapp-media', $1, now() - interval '2 hours'), ('whatsapp-media', $2, now() - interval '2 hours'), ('whatsapp-media', $3, now())",
      [directDocPath, `${F.connA}/orphan-old.pdf`, `${F.connA}/orphan-recent.pdf`],
    );
    const orphans = await sc2.query("select * from public.list_orphaned_whatsapp_media(50)");
    const orphanPaths = orphans.rows.map((r) => r.storage_path);
    check(
      "0032: list_orphaned_whatsapp_media lista apenas objetos antigos sem mensagem associada",
      orphanPaths.includes(`${F.connA}/orphan-old.pdf`)
        && !orphanPaths.includes(directDocPath)
        && !orphanPaths.includes(`${F.connA}/orphan-recent.pdf`),
    );

    // 4. Encaminhamento (#61 / 0033): conexão desconectada, cross-tenant, grupo e fluxo válido
    const convA2Row = await su.query(
      "select id from public.conversations where organization_id = $1 and customer_id = (select id from public.customers where organization_id = $1 and phone_number = '+554791333333')",
      [F.orgA],
    );
    const convA2 = convA2Row.rows[0]?.id;
    const msgARow = await su.query(
      "select id, content from public.messages where conversation_id = $1 and external_message_id = 'ext-a1'",
      [F.convA],
    );
    const msgAId = msgARow.rows[0]?.id;
    const msgBRow = await su.query(
      "select id from public.messages where conversation_id = $1 and external_message_id = 'ext-b1'",
      [F.convB],
    );
    const msgBId = msgBRow.rows[0]?.id;

    // Neste ponto F.connA ainda está 'disconnected' (linha 292): deve bloquear encaminhamento!
    await expectError(
      clientA.query("select public.authorize_message_forward($1,$2,$3)", [F.convA, msgAId, convA2]),
      "0033: authorize_message_forward bloqueia destino com conexão desconectada",
      "22023",
    );

    // Reconecta F.connA para validar demais cenários
    await sc2.query("select * from public.set_baileys_connection_status($1,'connected')", [F.connA]);

    await expectError(
      clientA.query("select public.authorize_message_forward($1,$2,$3)", [F.convA, msgAId, F.convA]),
      "0033: authorize_message_forward bloqueia encaminhar para a mesma conversa",
      "22023",
    );
    await expectError(
      clientA.query("select public.authorize_message_forward($1,$2,$3)", [F.convA, msgAId, groupConvId]),
      "0033: authorize_message_forward bloqueia encaminhar para conversa de grupo",
      "22023",
    );
    await expectError(
      clientA.query("select public.authorize_message_forward($1,$2,$3)", [F.convB, msgBId, convA2]),
      "0033: authorize_message_forward bloqueia origem de outro tenant",
      "22023",
    );
    await expectError(
      clientA.query("select public.authorize_message_forward($1,$2,$3)", [F.convA, msgAId, F.convB]),
      "0033: authorize_message_forward bloqueia destino de outro tenant",
      "22023",
    );
    await expectError(
      clientA.query(
        "select public.authorize_message_forward($1,$2,$3)",
        [F.convA, msgAId, F.convAWithForeignConnection],
      ),
      "0033: authorize_message_forward bloqueia conexão vinculada a outro tenant",
      "22023",
    );
    await expectError(
      clientA.query(
        "select public.authorize_message_forward($1,$2,$3)",
        [groupConvId, groupDocMsgId, convA2],
      ),
      "0033: authorize_message_forward bloqueia mídia ainda pendente",
      "22023",
    );

    const authForwardText = (await clientA.query(
      "select public.authorize_message_forward($1,$2,$3) as scope",
      [F.convA, msgAId, convA2],
    )).rows[0].scope;
    const authForwardDoc = (await clientA.query(
      "select public.authorize_message_forward($1,$2,$3) as scope",
      [F.convA, directDocMsgId, convA2],
    )).rows[0].scope;
    check(
      "0033: authorize_message_forward autoriza texto e documento prontos dentro do mesmo tenant",
      authForwardText?.target_connection_id === F.connA
        && authForwardText?.target_phone === "+554791333333"
        && authForwardText?.content === "Olá A"
        && authForwardDoc?.message_type === "document"
        && authForwardDoc?.media_storage_path === directDocPath,
    );

    // Simula persistência da mensagem encaminhada em convA2 e marcação de metadados
    await sc2.query(
      "select public.ingest_baileys_message_v3($1,'fwd-msg-1','outbound','text','Olá A','+554791333333','Nome recebido do WhatsApp',null,now(),null,null,null,'live','554791333333@s.whatsapp.net','direct',null,null)",
      [F.connA],
    );
    await expectError(
      sc2.query(
        "select public.mark_baileys_message_forwarded($1,'554791333333@s.whatsapp.net','fwd-msg-1',$2)",
        [F.connA, msgBId],
      ),
      "0033: mark_baileys_message_forwarded rejeita referência de mensagem de outro tenant",
      "42501",
    );
    await sc2.query(
      "select public.mark_baileys_message_forwarded($1,'554791333333@s.whatsapp.net','fwd-msg-1',$2)",
      [F.connA, msgAId],
    );

    const listedTarget = await clientA.query(
      "select id, content, is_forwarded, forwarded_from_message_id from public.list_conversation_messages($1, 20)",
      [convA2],
    );
    const forwardedRow = listedTarget.rows.find((r) => r.is_forwarded === true);
    const originalAfter = await su.query(
      "select content, is_forwarded, forwarded_from_message_id from public.messages where id = $1",
      [msgAId],
    );
    check(
      "0033: mensagem encaminhada aparece no destino com referência à origem e preserva original intacta",
      forwardedRow?.content === "Olá A"
        && forwardedRow?.forwarded_from_message_id === msgAId
        && originalAfter.rows[0]?.content === "Olá A"
        && originalAfter.rows[0]?.is_forwarded === false
        && originalAfter.rows[0]?.forwarded_from_message_id === null,
    );

    await clientA.end();
    await sc2.end();
    await su.end();
  }

  // ===== Resumo =====
  const pass = results.filter((r) => r.ok).length;
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\n=== RLS AUDIT: ${pass} passed, ${fail} failed, ${results.length} total ===`);
  if (fail > 0) {
    console.log("FAILURES:");
    for (const r of results.filter((x) => !x.ok)) console.log(`  - ${r.name}: ${r.detail}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("FATAL:", e.message);
  process.exit(2);
});
