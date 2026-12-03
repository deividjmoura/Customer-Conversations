import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE);
const dbConfig = {
  host: "127.0.0.1",
  port: 55432,
  user: "user",
  database: process.env.CC_AUDIT_DB ?? "cc_audit",
};
const c = new Client(dbConfig);

let passed = 0;

function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`[PASS] ${name}`);
  passed += 1;
}

function sha256Hex(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function expectPgError(sql, params, expectedCode, name) {
  await c.query("savepoint sp_expect_err");
  let caught = null;
  try {
    await c.query(sql, params);
  } catch (err) {
    caught = err;
  }
  await c.query("rollback to savepoint sp_expect_err");
  check(`${name} (code=${expectedCode})`, caught?.code ?? null, expectedCode);
  return caught;
}

async function asAuthenticated(uid, email = `${uid}@example.com`) {
  await c.query("reset role");
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ uid, role: "authenticated", email }),
  ]);
}

async function asServiceRole() {
  await c.query("reset role");
  await c.query("set local role service_role");
}

async function asAnon() {
  await c.query("reset role");
  await c.query("set local role anon");
  await c.query("select set_config('request.jwt.claims', '{}', true)");
}

await c.connect();

try {
  // ---------------------------------------------------------------------------
  // A. Teste real de concorrência entre múltiplas conexões PostgreSQL (quando
  //    executando em PostgreSQL multi-sessão real no CI / test:db).
  // ---------------------------------------------------------------------------
  if (process.env.CC_SINGLE_SESSION !== "1") {
    const emailBurstKey = `email:${sha256Hex("concurrent-burst@orga.com.br")}`;
    const ipBurstKey = `ip:${sha256Hex("203.0.113.200")}`;
    const workers = Array.from({ length: 6 }, () => new Client(dbConfig));
    await Promise.all(workers.map((w) => w.connect()));
    try {
      const results = await Promise.all(
        workers.map(async (w) => {
          const out = await w.query(
            "select public.consume_auth_rate_limit($1, $2) as r",
            [emailBurstKey, ipBurstKey],
          );
          return out.rows[0].r;
        }),
      );
      const allowedCount = results.filter((r) => r.allowed === true).length;
      const cooldownBlocked = results.filter(
        (r) => r.allowed === false && r.reason === "email_cooldown" && r.retry_after_seconds >= 1,
      ).length;
      check("concorrência real (6 conexões simultâneas): exatamente 1 envio autorizado", allowedCount, 1);
      check("concorrência real (6 conexões simultâneas): 5 bloqueados por cooldown", cooldownBlocked, 5);
    } finally {
      await c.query("delete from private.auth_rate_limits where bucket_key in ($1, $2)", [
        emailBurstKey,
        ipBurstKey,
      ]);
      await Promise.all(workers.map((w) => w.end().catch(() => {})));
    }
  }

  await c.query("begin");

  const orgCountStart = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;

  // 1. Usuário ainda não confirmado NÃO cria organização nem perfil.
  const uidUnconfirmed = "33333333-3333-4333-8333-333333333333";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'novo@cliente.com.br', null, $2::jsonb)`,
    [
      uidUnconfirmed,
      JSON.stringify({
        full_name: "Ana Costa",
        organization_name: "Loja Costa",
        organization_id: F.orgA, // tentativa maliciosa de escolher tenant
        role: "superadmin", // tentativa maliciosa de escolher role
        legal_terms_version: "0.2-draft",
        legal_privacy_version: "0.2-draft",
        legal_accepted_at: "2026-12-03T12:00:00Z",
      }),
    ],
  );

  check(
    "usuário sem e-mail confirmado não cria organização",
    (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
    orgCountStart,
  );
  check(
    "usuário sem e-mail confirmado não cria perfil",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidUnconfirmed])).rows[0].n,
    0,
  );

  // RPC direta antes da confirmação do e-mail deve ser rejeitada.
  await asAuthenticated(uidUnconfirmed, "novo@cliente.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Ana Costa', 'Loja Costa', null)",
    [],
    "42501",
    "RPC bloqueia provisionamento antes de email_confirmed_at",
  );
  await c.query("reset role");

  // 2. Confirmação do e-mail cria exatamente 1 organização própria (ignorando organization_id do metadata),
  //    define o primeiro usuário como admin/owner e grava os aceites legais explícitos do cadastro.
  await c.query("update auth.users set email_confirmed_at = now() where id = $1", [uidUnconfirmed]);

  const createdProfile = (
    await c.query("select organization_id, full_name, role from public.profiles where id = $1", [uidUnconfirmed])
  ).rows[0];
  assert(createdProfile, "perfil deve existir após confirmação do e-mail");
  assert.notEqual(createdProfile.organization_id, F.orgA, "nunca deve aceitar organization_id vindo do navegador");
  check("primeiro usuário recebe papel admin", createdProfile.role, "admin");
  check("nome de exibição configurado no perfil", createdProfile.full_name, "Ana Costa");

  const createdOrg = (
    await c.query("select id, name, owner_user_id from public.organizations where id = $1", [
      createdProfile.organization_id,
    ])
  ).rows[0];
  check("organização criada com nome informado", createdOrg.name, "Loja Costa");
  check("owner_user_id aponta para o primeiro usuário", createdOrg.owner_user_id, uidUnconfirmed);

  const signupConsents = (
    await c.query(
      `select document_type, document_version, acceptance_scope
       from public.legal_acceptances
       where user_id = $1
       order by document_type asc`,
      [uidUnconfirmed],
    )
  ).rows;
  check("aceites de Termos e Privacidade gravados na confirmação", signupConsents, [
    { document_type: "privacy_policy", document_version: "0.2-draft", acceptance_scope: "account_signup" },
    { document_type: "terms_of_use", document_version: "0.2-draft", acceptance_scope: "account_signup" },
  ]);

  // 3. Cadastro e login repetidos: 2ª e 3ª chamadas são idempotentes (zero orgs/perfis/aceites duplicados).
  const orgCountAfterConfirm = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  await asAuthenticated(uidUnconfirmed, "novo@cliente.com.br");
  const repeat1 = (
    await c.query("select public.provision_authenticated_account('Outro Nome', 'Outra Empresa', null) as r")
  ).rows[0].r;
  const repeat2 = (
    await c.query("select public.provision_authenticated_account(null, null, null) as r")
  ).rows[0].r;
  check("repetição 1 retorna mesma organização", repeat1.organization_id, createdProfile.organization_id);
  check("repetição 2 retorna mesma organização", repeat2.organization_id, createdProfile.organization_id);
  check("repetição informa created_organization=false", repeat1.created_organization, false);
  await c.query("reset role");
  check(
    "nenhuma organização duplicada após cadastro/login repetidos",
    (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
    orgCountAfterConfirm,
  );
  check(
    "nenhum aceite duplicado após cadastro/login repetidos",
    (await c.query("select count(*)::int as n from public.legal_acceptances where user_id = $1", [uidUnconfirmed])).rows[0].n,
    2,
  );

  // 4. Privilégios mínimos: anon/authenticated não acessam tabelas privadas nem colunas sensíveis.
  await asAnon();
  await expectPgError("select * from public.organization_invitations", [], "42501", "anon não lê convites");
  await expectPgError("select * from public.legal_acceptances", [], "42501", "anon não lê aceites");
  await expectPgError("select * from private.auth_rate_limits", [], "42501", "anon não lê private.auth_rate_limits");
  await expectPgError(
    "select public.provision_authenticated_account(null, null, null)",
    [],
    "42501",
    "anon não executa provision_authenticated_account",
  );

  await asAuthenticated(F.uidA, "admin-a@x");
  await expectPgError(
    "select token_hash from public.organization_invitations",
    [],
    "42501",
    "authenticated não pode ler coluna sensível token_hash",
  );
  await expectPgError(
    "select * from private.auth_rate_limits",
    [],
    "42501",
    "authenticated não lê private.auth_rate_limits",
  );
  await expectPgError(
    `insert into public.legal_acceptances (user_id, organization_id, document_type, document_version, acceptance_scope)
     values ($1, $2, 'terms_of_use', '0.2-draft', 'account_signup')`,
    [F.uidA, F.orgA],
    "42501",
    "authenticated não faz INSERT direto em legal_acceptances",
  );

  // 5. Convites multi-tenant (hash SHA-256, bloqueio cross-tenant, expirados, revogados e reutilizados).
  const inviteOut = (
    await c.query("select public.create_organization_invitation('membro@orga.com.br', 'member') as r")
  ).rows[0].r;
  check("convite pertence à Org A", inviteOut.organization_id, F.orgA);
  check("convite emitido com papel member", inviteOut.role, "member");
  assert(typeof inviteOut.invite_token === "string" && inviteOut.invite_token.length >= 32);

  // Admin da Org B não enxerga nem revoga convite da Org A (tentativa cross-tenant).
  await asAuthenticated(F.uidB, "admin-b@x");
  check(
    "Admin B não enxerga convites da Org A via RLS",
    (await c.query("select id from public.organization_invitations where id = $1", [inviteOut.invitation_id]))
      .rowCount,
    0,
  );
  await expectPgError(
    "select public.revoke_organization_invitation($1)",
    [inviteOut.invitation_id],
    "P0002",
    "Admin B não revoga convite da Org A",
  );

  // Usuário existente (uidB, já pertencente à Org B) não pode aceitar convite de outra organização.
  await expectPgError(
    "select public.provision_authenticated_account(null, null, $1)",
    [inviteOut.invite_token],
    "23505",
    "usuário já vinculado a outra org não aceita convite externo",
  );

  // Usuário com OUTRO e-mail confirmado não pode sequestrar o token de convite.
  await c.query("reset role");
  const uidWrongEmail = "44444444-4444-4444-8444-444444444444";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'intruso@outro.com', now(), $2::jsonb)`,
    [uidWrongEmail, JSON.stringify({ invite_token_hash: sha256Hex(inviteOut.invite_token) })],
  );
  check(
    "convite com e-mail divergente não cria perfil indevido",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidWrongEmail])).rows[0].n,
    0,
  );
  await asAuthenticated(uidWrongEmail, "intruso@outro.com");
  await expectPgError(
    "select public.provision_authenticated_account('Intruso', null, $1)",
    [inviteOut.invite_token],
    "42501",
    "RPC rejeita token de convite para e-mail divergente",
  );

  // Convidado legítimo confirma o e-mail usando invite_token_hash (sem token aberto em metadata)
  // e entra exatamente na Org A como 'member', sem criar organização extra.
  await c.query("reset role");
  const orgCountBeforeInviteJoin = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  const uidInvited = "55555555-5555-4555-8555-555555555555";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'membro@orga.com.br', null, $2::jsonb)`,
    [uidInvited, JSON.stringify({ full_name: "Carlos Membro", invite_token_hash: sha256Hex(inviteOut.invite_token) })],
  );
  check(
    "convidado não confirmado ainda não tem perfil",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidInvited])).rows[0].n,
    0,
  );
  await c.query("update auth.users set email_confirmed_at = now() where id = $1", [uidInvited]);

  const invitedProfile = (
    await c.query("select organization_id, role, full_name from public.profiles where id = $1", [uidInvited])
  ).rows[0];
  check("convidado vinculado à Org A", invitedProfile.organization_id, F.orgA);
  check("convidado recebe papel member", invitedProfile.role, "member");
  check(
    "entrada por convite não cria organização extra",
    (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
    orgCountBeforeInviteJoin,
  );

  // Tentativa de REUTILIZAR o mesmo convite já aceito por outra conta deve falhar fechado!
  const uidReuseInvite = "56565656-5656-4565-8565-565656565656";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'membro@orga.com.br', now(), $2::jsonb)`,
    [uidReuseInvite, JSON.stringify({ invite_token_hash: sha256Hex(inviteOut.invite_token) })],
  );
  check(
    "convite já utilizado não provisiona segunda conta no trigger",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidReuseInvite])).rows[0].n,
    0,
  );
  await asAuthenticated(uidReuseInvite, "membro@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Clone', null, $1)",
    [inviteOut.invite_token],
    "42501",
    "convite reutilizado é rejeitado pela RPC",
  );

  // Convite REVOGADO deve ser rejeitado antes de criar perfil ou organização.
  await asAuthenticated(F.uidA, "admin-a@x");
  const revokedInvite = (
    await c.query("select public.create_organization_invitation('revogado@orga.com.br', 'member') as r")
  ).rows[0].r;
  const revokeOut = (
    await c.query("select public.revoke_organization_invitation($1) as r", [revokedInvite.invitation_id])
  ).rows[0].r;
  check("admin revoga convite pendente da própria org", revokeOut.revoked, true);

  await c.query("reset role");
  const uidRevoked = "57575757-5757-4575-8575-575757575757";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'revogado@orga.com.br', now(), $2::jsonb)`,
    [uidRevoked, JSON.stringify({ invite_token_hash: sha256Hex(revokedInvite.invite_token) })],
  );
  check(
    "convite revogado não cria perfil no trigger",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidRevoked])).rows[0].n,
    0,
  );
  await asAuthenticated(uidRevoked, "revogado@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Revogado', null, $1)",
    [revokedInvite.invite_token],
    "42501",
    "convite revogado é rejeitado pela RPC",
  );

  // Convite EXPIRADO deve ser rejeitado.
  await asAuthenticated(F.uidA, "admin-a@x");
  const expiredInvite = (
    await c.query("select public.create_organization_invitation('expirado@orga.com.br', 'member') as r")
  ).rows[0].r;
  await c.query("reset role");
  await c.query("update public.organization_invitations set expires_at = now() - interval '1 minute' where id = $1", [
    expiredInvite.invitation_id,
  ]);
  const uidExpired = "66666666-6666-4666-8666-666666666666";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'expirado@orga.com.br', now(), $2::jsonb)`,
    [uidExpired, JSON.stringify({ invite_token_hash: sha256Hex(expiredInvite.invite_token) })],
  );
  await asAuthenticated(uidExpired, "expirado@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Expirado', null, $1)",
    [expiredInvite.invite_token],
    "42501",
    "convite expirado é rejeitado",
  );

  // 6. Tentativas de ELEVAÇÃO DE PRIVILÉGIOS e ACESSO CRUZADO ENTRE TENANTS por membro autenticado.
  await asAuthenticated(uidInvited, "membro@orga.com.br");
  await expectPgError(
    "update public.profiles set role = 'admin' where id = $1",
    [uidInvited],
    "42501",
    "membro não consegue elevar o próprio role para admin",
  );
  await expectPgError(
    "update public.profiles set organization_id = $1 where id = $2",
    [F.orgB, uidInvited],
    "42501",
    "usuário não consegue mover o próprio perfil para outro tenant",
  );
  await expectPgError(
    "select public.create_organization_invitation('outro@orga.com.br', 'admin')",
    [],
    "42501",
    "membro comum não emite convites administrativos",
  );
  await expectPgError(
    "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, '{}'::jsonb)",
    [F.connA],
    "42501",
    "membro comum não registra consentimento administrativo de pareamento WhatsApp",
  );
  check(
    "membro da Org A não enxerga conversas da Org B",
    (await c.query("select id from public.conversations where organization_id = $1", [F.orgB])).rowCount,
    0,
  );
  check(
    "membro da Org A não enxerga conexões WhatsApp da Org B",
    (await c.query("select id from public.whatsapp_connections where organization_id = $1", [F.orgB])).rowCount,
    0,
  );

  // 7. Rate limit atômico no PostgreSQL: validação contra texto aberto, limites por e-mail/IP e expiração.
  await asAnon();
  await expectPgError(
    "select public.consume_auth_rate_limit('ana@empresa.com.br', '203.0.113.10')",
    [],
    "22023",
    "consume_auth_rate_limit rejeita e-mail/IP em texto aberto",
  );

  const rlEmail1 = `email:${sha256Hex("rl-user-1@orga.com.br")}`;
  const rlIp = `ip:${sha256Hex("198.51.100.77")}`;

  const firstAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("1ª solicitação de magic link permitida", firstAttempt.allowed, true);

  const immediateRetry = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("reenvio imediato bloqueado por cooldown", immediateRetry.allowed, false);
  check("motivo de bloqueio imediato é email_cooldown", immediateRetry.reason, "email_cooldown");
  assert(immediateRetry.retry_after_seconds >= 1);

  // Simula avanço de 61s entre tentativas até atingir o limite de 5 por 15m do mesmo e-mail.
  await c.query("reset role");
  for (let attempt = 2; attempt <= 5; attempt++) {
    await c.query(
      "update private.auth_rate_limits set last_request_at = clock_timestamp() - interval '61 seconds' where bucket_key = $1",
      [rlEmail1],
    );
    await asAnon();
    const res = (
      await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
    ).rows[0].r;
    check(`tentativa ${attempt}/5 após cooldown é permitida`, res.allowed, true);
    await c.query("reset role");
  }

  await c.query(
    "update private.auth_rate_limits set last_request_at = clock_timestamp() - interval '61 seconds' where bucket_key = $1",
    [rlEmail1],
  );
  await asAnon();
  const sixthEmailAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("6ª tentativa na janela de 15m bloqueada por email_window", sixthEmailAttempt, {
    allowed: false,
    reason: "email_window",
    retry_after_seconds: sixthEmailAttempt.retry_after_seconds,
  });

  // Completa o limite de 12 solicitações do mesmo IP usando outros e-mails distintos.
  for (let idx = 6; idx <= 12; idx++) {
    const otherEmail = `email:${sha256Hex(`rl-other-${idx}@orga.com.br`)}`;
    const res = (
      await c.query("select public.consume_auth_rate_limit($1, $2) as r", [otherEmail, rlIp])
    ).rows[0].r;
    check(`solicitação ${idx}/12 do mesmo IP é permitida`, res.allowed, true);
  }

  const thirteenthIpAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [
      `email:${sha256Hex("rl-other-13@orga.com.br")}`,
      rlIp,
    ])
  ).rows[0].r;
  check("13ª solicitação do mesmo IP bloqueada por ip_window", thirteenthIpAttempt.allowed, false);
  check("motivo de bloqueio do IP é ip_window", thirteenthIpAttempt.reason, "ip_window");

  // Expiração da janela libera novamente o envio e limpa entradas vencidas.
  await c.query("reset role");
  await c.query(
    "update private.auth_rate_limits set expires_at = clock_timestamp() - interval '1 second', last_request_at = clock_timestamp() - interval '16 minutes'",
  );
  await asAnon();
  const afterWindowExpiry = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("após expirar a janela, nova solicitação volta a ser permitida", afterWindowExpiry.allowed, true);

  // 8. Compatibilidade entre 0039 (purga definitiva de conexão) e 0040 (legal_acceptances).
  await asAuthenticated(F.uidA, "admin-a@x");
  await expectPgError(
    "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, '{}'::jsonb)",
    [F.connB],
    "42501",
    "Admin A não grava consentimento para conexão WhatsApp da Org B",
  );

  const secondaryConnOut = (
    await c.query("select public.ensure_whatsapp_connection('+5547988887777', 'business') as r")
  ).rows[0].r;
  const secondaryConnId = secondaryConnOut.connection_id;

  const waConsent = (
    await c.query(
      "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, $2::jsonb) as r",
      [secondaryConnId, JSON.stringify({ account_authorized: true, baileys_acknowledged: true })],
    )
  ).rows[0].r;
  check("consentimento WhatsApp registrado para conexão secundária", waConsent.document_type, "whatsapp_connection_consent");

  // Solicita e executa purga definitiva (0039) na conexão secundária e verifica ON DELETE SET NULL em legal_acceptances.
  await asServiceRole();
  await c.query(
    "select public.request_whatsapp_connection_purge($1, '+5547988887777', $2, $3)",
    [secondaryConnId, F.uidA, F.connA],
  );

  await asAuthenticated(F.uidA, "admin-a@x");
  await expectPgError(
    "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, '{}'::jsonb)",
    [secondaryConnId],
    "55000",
    "conexão com exclusão pendente (0039) recusa novo consentimento de pareamento",
  );

  await asServiceRole();
  const purgeRes = (
    await c.query("select public.purge_whatsapp_connection_data($1, '+5547988887777') as r", [secondaryConnId])
  ).rows[0].r;
  check("purga definitiva (0039) conclui com legal_acceptances presente (0040)", purgeRes.deleted, true);

  await c.query("reset role");
  const preservedAcceptance = (
    await c.query(
      "select document_type, whatsapp_connection_id from public.legal_acceptances where id = $1",
      [waConsent.acceptance_id],
    )
  ).rows[0];
  check("trilha legal_acceptances preservada com whatsapp_connection_id nulo após purga", preservedAcceptance, {
    document_type: "whatsapp_connection_consent",
    whatsapp_connection_id: null,
  });

  // Admin B não enxerga registros de aceite da Org A.
  await asAuthenticated(F.uidB, "admin-b@x");
  check(
    "Admin B não lê aceites legais da Org A",
    (await c.query("select id from public.legal_acceptances where organization_id = $1", [F.orgA])).rowCount,
    0,
  );

  await c.query("rollback");
  console.log(`\n=== AUTH PROVISIONING, RATE LIMIT & CONSENT AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
