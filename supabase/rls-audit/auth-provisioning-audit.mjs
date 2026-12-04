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

function validConsentMeta(extra = {}) {
  return {
    accepted_terms: true,
    accepted_privacy: true,
    legal_terms_version: "0.2-draft",
    legal_privacy_version: "0.2-draft",
    legal_accepted_at: new Date().toISOString(),
    ...extra,
  };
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
  // A. Teste real de concorrência entre múltiplas conexões PostgreSQL via
  //    service_role (mesmo e-mail + múltiplos usuários distintos sem IP).
  // ---------------------------------------------------------------------------
  if (process.env.CC_SINGLE_SESSION !== "1") {
    const emailBurstKey = `email:${sha256Hex("concurrent-burst@orga.com.br")}`;
    const ipBurstKey = `ip:${sha256Hex("203.0.113.200")}`;
    const distinctEmailKeys = Array.from({ length: 6 }, (_, idx) =>
      `email:${sha256Hex(`concurrent-distinct-${idx}@orga.com.br`)}`,
    );
    const workers = Array.from({ length: 6 }, () => new Client(dbConfig));
    await Promise.all(workers.map((w) => w.connect()));
    try {
      // 1) 6 chamadas concorrentes para o MESMO e-mail: apenas 1 passa.
      const sameEmailResults = await Promise.all(
        workers.map(async (w) => {
          await w.query("begin");
          await w.query("set local role service_role");
          const out = await w.query(
            "select public.consume_auth_rate_limit($1, $2) as r",
            [emailBurstKey, ipBurstKey],
          );
          await w.query("commit");
          return out.rows[0].r;
        }),
      );
      const allowedCount = sameEmailResults.filter((r) => r.allowed === true).length;
      const cooldownBlocked = sameEmailResults.filter(
        (r) => r.allowed === false && r.reason === "email_cooldown" && r.retry_after_seconds >= 1,
      ).length;
      check("concorrência real (6 conexões simultâneas, mesmo e-mail): exatamente 1 envio autorizado", allowedCount, 1);
      check("concorrência real (6 conexões simultâneas, mesmo e-mail): 5 bloqueados por cooldown", cooldownBlocked, 5);

      // 2) 6 chamadas concorrentes de USUÁRIOS DIFERENTES sem IP confiável (p_ip_key = null): todas as 6 passam.
      const distinctResults = await Promise.all(
        workers.map(async (w, idx) => {
          await w.query("begin");
          await w.query("set local role service_role");
          const out = await w.query(
            "select public.consume_auth_rate_limit($1, null) as r",
            [distinctEmailKeys[idx]],
          );
          await w.query("commit");
          return out.rows[0].r;
        }),
      );
      check(
        "concorrência real (6 usuários diferentes sem IP): todos os 6 autorizados sem bloqueio global",
        distinctResults.filter((r) => r.allowed === true).length,
        6,
      );
    } finally {
      await c.query(
        "delete from private.auth_rate_limits where bucket_key = any($1::text[])",
        [[emailBurstKey, ipBurstKey, ...distinctEmailKeys]],
      );
      await Promise.all(workers.map((w) => w.end().catch(() => {})));
    }
  }

  await c.query("begin");

  const orgCountStart = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;

  // ---------------------------------------------------------------------------
  // 1. Bloqueio de cadastro direto no Supabase Auth SEM aceite jurídico ou com
  //    metadados adulterados / versões inválidas / datas implausíveis.
  // ---------------------------------------------------------------------------
  const tamperCases = [
    {
      uid: "30000000-0000-4000-8000-000000000001",
      email: "sem-aceite@bypass.com",
      meta: {},
      expectedCode: "42501",
      label: "cadastro direto no Supabase Auth sem metadados de aceite",
    },
    {
      uid: "30000000-0000-4000-8000-000000000002",
      email: "checkbox-falso@bypass.com",
      meta: validConsentMeta({ accepted_privacy: false }),
      expectedCode: "42501",
      label: "accepted_privacy=false rejeitado",
    },
    {
      uid: "30000000-0000-4000-8000-000000000003",
      email: "checkbox-string@bypass.com",
      meta: validConsentMeta({ accepted_terms: "true" }),
      expectedCode: "42501",
      label: "accepted_terms como string em vez de boolean rejeitado",
    },
    {
      uid: "30000000-0000-4000-8000-000000000004",
      email: "so-termos@bypass.com",
      meta: {
        accepted_terms: true,
        accepted_privacy: true,
        legal_terms_version: "0.2-draft",
        legal_accepted_at: new Date().toISOString(),
      },
      expectedCode: "42501",
      label: "ausência de legal_privacy_version rejeitada",
    },
    {
      uid: "30000000-0000-4000-8000-000000000005",
      email: "versao-inventada@bypass.com",
      meta: validConsentMeta({ legal_terms_version: "9.9.9-fake" }),
      expectedCode: "22023",
      label: "versão inventada de Termos rejeitada",
    },
    {
      uid: "30000000-0000-4000-8000-000000000006",
      email: "versao-antiga@bypass.com",
      meta: validConsentMeta({ legal_privacy_version: "0.1-draft" }),
      expectedCode: "22023",
      label: "versão antiga/inativa de Privacidade rejeitada",
    },
    {
      uid: "30000000-0000-4000-8000-000000000007",
      email: "data-adulterada@bypass.com",
      meta: validConsentMeta({ legal_accepted_at: "data-invalida" }),
      expectedCode: "42501",
      label: "legal_accepted_at inválido rejeitado",
    },
    {
      uid: "30000000-0000-4000-8000-000000000008",
      email: "data-futura@bypass.com",
      meta: validConsentMeta({ legal_accepted_at: "2099-01-01T00:00:00Z" }),
      expectedCode: "42501",
      label: "legal_accepted_at no futuro rejeitado",
    },
  ];

  for (const tc of tamperCases) {
    await c.query("reset role");
    await c.query(
      `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
       values ($1, $2, now(), $3::jsonb)`,
      [tc.uid, tc.email, JSON.stringify(tc.meta)],
    );
    check(
      `${tc.label}: trigger não cria organização parcial`,
      (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
      orgCountStart,
    );
    check(
      `${tc.label}: trigger não cria perfil parcial`,
      (await c.query("select count(*)::int as n from public.profiles where id = $1", [tc.uid])).rows[0].n,
      0,
    );
    check(
      `${tc.label}: nenhum aceite gravado`,
      (await c.query("select count(*)::int as n from public.legal_acceptances where user_id = $1", [tc.uid])).rows[0].n,
      0,
    );

    await asAuthenticated(tc.uid, tc.email);
    await expectPgError(
      "select public.provision_authenticated_account('Bypass', 'Org Bypass', null)",
      [],
      tc.expectedCode,
      `${tc.label}: RPC provision_authenticated_account bloqueia`,
    );
    await c.query("reset role");
    check(
      `${tc.label}: nenhuma organização deixada após erro na RPC`,
      (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
      orgCountStart,
    );
    check(
      `${tc.label}: nenhum perfil deixado após erro na RPC`,
      (await c.query("select count(*)::int as n from public.profiles where id = $1", [tc.uid])).rows[0].n,
      0,
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Fluxo legítimo pós-confirmação de e-mail + idempotência.
  // ---------------------------------------------------------------------------
  const uidUnconfirmed = "33333333-3333-4333-8333-333333333333";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'novo@cliente.com.br', null, $2::jsonb)`,
    [
      uidUnconfirmed,
      JSON.stringify(
        validConsentMeta({
          full_name: "Ana Costa",
          organization_name: "Loja Costa",
          organization_id: F.orgA, // tentativa maliciosa de escolher tenant
          role: "superadmin", // tentativa maliciosa de escolher role
        }),
      ),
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

  await asAuthenticated(uidUnconfirmed, "novo@cliente.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Ana Costa', 'Loja Costa', null)",
    [],
    "42501",
    "RPC bloqueia provisionamento antes de email_confirmed_at",
  );
  await c.query("reset role");

  await c.query("update auth.users set email_confirmed_at = now() where id = $1", [uidUnconfirmed]);

  const createdProfile = (
    await c.query("select organization_id, full_name, role from public.profiles where id = $1", [uidUnconfirmed])
  ).rows[0];
  assert(createdProfile, "perfil deve existir após confirmação do e-mail com aceites válidos");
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

  // Cadastro e login repetidos são idempotentes (mesmo quando metadata futuro não traz novo aceite).
  const orgCountAfterConfirm = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  await c.query("update auth.users set raw_user_meta_data = '{}'::jsonb where id = $1", [uidUnconfirmed]);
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

  // ---------------------------------------------------------------------------
  // 3. Privilégios mínimos: anon e authenticated NUNCA executam consume_auth_rate_limit
  //    nem acessam tabelas privadas (auth_rate_limits e legal_document_versions).
  // ---------------------------------------------------------------------------
  const sampleEmailKey = `email:${sha256Hex("priv-check@orga.com.br")}`;
  const sampleIpKey = `ip:${sha256Hex("198.51.100.250")}`;

  await asAnon();
  await expectPgError("select * from public.organization_invitations", [], "42501", "anon não lê convites");
  await expectPgError("select * from public.legal_acceptances", [], "42501", "anon não lê aceites");
  await expectPgError("select * from private.auth_rate_limits", [], "42501", "anon não lê private.auth_rate_limits");
  await expectPgError(
    "select * from private.legal_document_versions",
    [],
    "42501",
    "anon não lê private.legal_document_versions",
  );
  await expectPgError(
    "select public.consume_auth_rate_limit($1, $2)",
    [sampleEmailKey, sampleIpKey],
    "42501",
    "anon é bloqueado ao chamar consume_auth_rate_limit diretamente",
  );
  await expectPgError(
    "select public.consume_auth_rate_limit($1, null)",
    [sampleEmailKey],
    "42501",
    "anon é bloqueado ao chamar consume_auth_rate_limit sem IP",
  );
  await expectPgError(
    "select public.provision_authenticated_account(null, null, null)",
    [],
    "42501",
    "anon não executa provision_authenticated_account",
  );

  await asAuthenticated(F.uidA, "admin-a@x");
  await expectPgError(
    "select public.consume_auth_rate_limit($1, $2)",
    [sampleEmailKey, sampleIpKey],
    "42501",
    "authenticated é bloqueado ao chamar consume_auth_rate_limit diretamente",
  );
  await expectPgError(
    "select public.consume_auth_rate_limit($1, null)",
    [sampleEmailKey],
    "42501",
    "authenticated é bloqueado ao chamar consume_auth_rate_limit sem IP",
  );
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
    "select * from private.legal_document_versions",
    [],
    "42501",
    "authenticated não lê nem adultera private.legal_document_versions",
  );
  await expectPgError(
    `insert into public.legal_acceptances (user_id, organization_id, document_type, document_version, acceptance_scope)
     values ($1, $2, 'terms_of_use', '0.2-draft', 'account_signup')`,
    [F.uidA, F.orgA],
    "42501",
    "authenticated não faz INSERT direto em legal_acceptances",
  );

  await asServiceRole();
  await expectPgError(
    "select * from private.auth_rate_limits",
    [],
    "42501",
    "service_role também não possui acesso direto à tabela private.auth_rate_limits",
  );
  await expectPgError(
    "select * from private.legal_document_versions",
    [],
    "42501",
    "service_role não possui acesso direto à tabela private.legal_document_versions",
  );

  // ---------------------------------------------------------------------------
  // 4. Convites multi-tenant: NUNCA contornam aceite jurídico e bloqueiam cross-tenant.
  // ---------------------------------------------------------------------------
  await asAuthenticated(F.uidA, "admin-a@x");
  const inviteOut = (
    await c.query("select public.create_organization_invitation('membro@orga.com.br', 'member') as r")
  ).rows[0].r;
  check("convite pertence à Org A", inviteOut.organization_id, F.orgA);
  check("convite emitido com papel member", inviteOut.role, "member");
  assert(typeof inviteOut.invite_token === "string" && inviteOut.invite_token.length >= 32);

  // Admin da Org B não enxerga nem revoga convite da Org A.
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
  await expectPgError(
    "select public.provision_authenticated_account(null, null, $1)",
    [inviteOut.invite_token],
    "23505",
    "usuário já vinculado a outra org não aceita convite externo",
  );

  // Usuário com OUTRO e-mail confirmado não pode sequestrar o token de convite (mesmo com aceite válido).
  await c.query("reset role");
  const uidWrongEmail = "44444444-4444-4444-8444-444444444444";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'intruso@outro.com', now(), $2::jsonb)`,
    [uidWrongEmail, JSON.stringify(validConsentMeta({ invite_token_hash: sha256Hex(inviteOut.invite_token) }))],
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

  // Convidado legítimo tentando entrar SEM aceite jurídico é bloqueado e NÃO consome o convite!
  await c.query("reset role");
  const orgCountBeforeInviteJoin = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  const uidInvited = "55555555-5555-4555-8555-555555555555";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'membro@orga.com.br', now(), $2::jsonb)`,
    [uidInvited, JSON.stringify({ full_name: "Carlos Membro", invite_token_hash: sha256Hex(inviteOut.invite_token) })],
  );
  check(
    "convidado sem aceite jurídico não recebe perfil no trigger",
    (await c.query("select count(*)::int as n from public.profiles where id = $1", [uidInvited])).rows[0].n,
    0,
  );
  await asAuthenticated(uidInvited, "membro@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Carlos Membro', null, $1)",
    [inviteOut.invite_token],
    "42501",
    "convite não contorna exigência de aceites jurídicos",
  );
  await c.query("reset role");
  check(
    "convite permanece intacto (accepted_at nulo) após tentativa sem aceite",
    (
      await c.query("select accepted_at from public.organization_invitations where id = $1", [
        inviteOut.invitation_id,
      ])
    ).rows[0].accepted_at,
    null,
  );

  // Convidado com versão adulterada também é rejeitado sem consumir o convite.
  await c.query(
    "update auth.users set raw_user_meta_data = $2::jsonb where id = $1",
    [
      uidInvited,
      JSON.stringify(
        validConsentMeta({
          full_name: "Carlos Membro",
          legal_terms_version: "0.0-adulterado",
          invite_token_hash: sha256Hex(inviteOut.invite_token),
        }),
      ),
    ],
  );
  await asAuthenticated(uidInvited, "membro@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Carlos Membro', null, $1)",
    [inviteOut.invite_token],
    "22023",
    "convite com versão jurídica adulterada é rejeitado",
  );

  // Após registrar os aceites vigentes válidos no cadastro, o convidado ingressa na Org A como member.
  await c.query("reset role");
  await c.query(
    "update auth.users set raw_user_meta_data = $2::jsonb where id = $1",
    [
      uidInvited,
      JSON.stringify(
        validConsentMeta({
          full_name: "Carlos Membro",
          invite_token_hash: sha256Hex(inviteOut.invite_token),
        }),
      ),
    ],
  );
  await asAuthenticated(uidInvited, "membro@orga.com.br");
  const inviteJoinResult = (
    await c.query("select public.provision_authenticated_account(null, null, $1) as r", [inviteOut.invite_token])
  ).rows[0].r;
  check("convidado com aceites vigentes provisionado com sucesso", inviteJoinResult, {
    provisioned: true,
    organization_id: F.orgA,
    role: "member",
    created_organization: false,
    joined_via_invite: true,
  });

  await c.query("reset role");
  check(
    "entrada por convite não cria organização extra",
    (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
    orgCountBeforeInviteJoin,
  );
  check(
    "aceites de Termos e Privacidade do convidado ficam vinculados à Org A",
    (
      await c.query(
        "select count(*)::int as n from public.legal_acceptances where user_id = $1 and organization_id = $2",
        [uidInvited, F.orgA],
      )
    ).rows[0].n,
    2,
  );

  // Tentativa de REUTILIZAR convite já aceito deve falhar fechado.
  const uidReuseInvite = "56565656-5656-4565-8565-565656565656";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'membro@orga.com.br', now(), $2::jsonb)`,
    [uidReuseInvite, JSON.stringify(validConsentMeta({ invite_token_hash: sha256Hex(inviteOut.invite_token) }))],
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

  // Convites REVOGADOS e EXPIRADOS continuam rejeitados mesmo com aceite jurídico válido.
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
    [uidRevoked, JSON.stringify(validConsentMeta({ invite_token_hash: sha256Hex(revokedInvite.invite_token) }))],
  );
  await asAuthenticated(uidRevoked, "revogado@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Revogado', null, $1)",
    [revokedInvite.invite_token],
    "42501",
    "convite revogado é rejeitado pela RPC",
  );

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
    [uidExpired, JSON.stringify(validConsentMeta({ invite_token_hash: sha256Hex(expiredInvite.invite_token) }))],
  );
  await asAuthenticated(uidExpired, "expirado@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Expirado', null, $1)",
    [expiredInvite.invite_token],
    "42501",
    "convite expirado é rejeitado",
  );

  // ---------------------------------------------------------------------------
  // 5. Tentativas de ELEVAÇÃO DE PRIVILÉGIOS e ACESSO CRUZADO ENTRE TENANTS.
  // ---------------------------------------------------------------------------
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

  // ---------------------------------------------------------------------------
  // 6. Rate limit via service_role: sem bucket global quando p_ip_key é nulo,
  //    limites por e-mail/IP confiável e rejeição de entradas inválidas.
  // ---------------------------------------------------------------------------
  await asServiceRole();
  await expectPgError(
    "select public.consume_auth_rate_limit('ana@empresa.com.br', '203.0.113.10')",
    [],
    "22023",
    "consume_auth_rate_limit rejeita e-mail/IP em texto aberto",
  );
  await expectPgError(
    `select public.consume_auth_rate_limit($1, $2)`,
    [`email:${sha256Hex("a@b.com")}`, `ip_unverified:${sha256Hex("global")}`],
    "22023",
    "consume_auth_rate_limit rejeita chave legada ip_unverified compartilhada",
  );

  // Sem IP confiável (p_ip_key = null): 20 usuários diferentes seguidos são todos permitidos
  // (acima do limite de 12 por IP, provando ausência de bloqueio global compartilhado).
  for (let idx = 1; idx <= 20; idx++) {
    const noIpEmailKey = `email:${sha256Hex(`sem-ip-user-${idx}@orga.com.br`)}`;
    const out = (
      await c.query("select public.consume_auth_rate_limit($1, null) as r", [noIpEmailKey])
    ).rows[0].r;
    assert.equal(out.allowed, true, `usuário ${idx} sem IP deve ser permitido`);
  }
  check("20 usuários distintos sem IP confiável autorizados sem bloqueio global", true, true);

  const repeatNoIp = (
    await c.query("select public.consume_auth_rate_limit($1, null) as r", [
      `email:${sha256Hex("sem-ip-user-1@orga.com.br")}`,
    ])
  ).rows[0].r;
  check("mesmo usuário sem IP continua protegido por email_cooldown", repeatNoIp.reason, "email_cooldown");

  // Com IP confiável resolvido: aplica email_cooldown, email_window (5/15m) e ip_window (12/15m).
  const rlEmail1 = `email:${sha256Hex("rl-user-1@orga.com.br")}`;
  const rlIp = `ip:${sha256Hex("198.51.100.77")}`;

  const firstAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("1ª solicitação com IP confiável permitida", firstAttempt.allowed, true);

  const immediateRetry = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("reenvio imediato bloqueado por email_cooldown", immediateRetry.reason, "email_cooldown");

  await c.query("reset role");
  for (let attempt = 2; attempt <= 5; attempt++) {
    await c.query(
      "update private.auth_rate_limits set last_request_at = clock_timestamp() - interval '61 seconds' where bucket_key = $1",
      [rlEmail1],
    );
    await asServiceRole();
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
  await asServiceRole();
  const sixthEmailAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("6ª tentativa na janela de 15m bloqueada por email_window", sixthEmailAttempt.reason, "email_window");

  for (let idx = 6; idx <= 12; idx++) {
    const otherEmail = `email:${sha256Hex(`rl-other-${idx}@orga.com.br`)}`;
    const res = (
      await c.query("select public.consume_auth_rate_limit($1, $2) as r", [otherEmail, rlIp])
    ).rows[0].r;
    assert.equal(res.allowed, true);
  }
  const thirteenthIpAttempt = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [
      `email:${sha256Hex("rl-other-13@orga.com.br")}`,
      rlIp,
    ])
  ).rows[0].r;
  check("13ª solicitação do mesmo IP confiável bloqueada por ip_window", thirteenthIpAttempt.reason, "ip_window");

  await c.query("reset role");
  await c.query(
    "update private.auth_rate_limits set expires_at = clock_timestamp() - interval '1 second', last_request_at = clock_timestamp() - interval '16 minutes'",
  );
  await asServiceRole();
  const afterWindowExpiry = (
    await c.query("select public.consume_auth_rate_limit($1, $2) as r", [rlEmail1, rlIp])
  ).rows[0].r;
  check("após expirar a janela, nova solicitação volta a ser permitida", afterWindowExpiry.allowed, true);

  // ---------------------------------------------------------------------------
  // 7. Validação estrita de versões oficiais vigentes em record_legal_acceptance,
  //    imutabilidade de histórico e compatibilidade com purga definitiva (0039).
  // ---------------------------------------------------------------------------
  await c.query("reset role");
  // Registra uma versão antiga/aposentada no catálogo para provar rejeição de versões antigas.
  await c.query(
    `insert into private.legal_document_versions (document_type, version, is_current, retired_at)
     values
       ('terms_of_use', '0.1-draft', false, now()),
       ('privacy_policy', '0.1-draft', false, now()),
       ('whatsapp_connection_consent', '0.1-draft', false, now())`,
  );

  await asAuthenticated(F.uidA, "admin-a@x");
  // Versões inventadas, antigas ou com espaços adulterados são rejeitadas para TODOS os 3 documentos.
  for (const badVersion of ["9.9.9-inventada", "0.1-draft", " 0.2-draft ", ""]) {
    await expectPgError(
      "select public.record_legal_acceptance('terms_of_use', $1, 'account_onboarding', null, '{}'::jsonb)",
      [badVersion],
      "22023",
      `record_legal_acceptance rejeita versão inválida (${JSON.stringify(badVersion)}) em terms_of_use`,
    );
    await expectPgError(
      "select public.record_legal_acceptance('privacy_policy', $1, 'account_onboarding', null, '{}'::jsonb)",
      [badVersion],
      "22023",
      `record_legal_acceptance rejeita versão inválida (${JSON.stringify(badVersion)}) em privacy_policy`,
    );
    await expectPgError(
      "select public.record_legal_acceptance('whatsapp_connection_consent', $1, 'whatsapp_pairing', $2, '{}'::jsonb)",
      [badVersion, F.connA],
      "22023",
      `record_legal_acceptance rejeita versão inválida (${JSON.stringify(badVersion)}) em whatsapp_connection_consent`,
    );
  }

  // Versões vigentes oficiais ('0.2-draft') são aceitas e idempotentes sem sobrescrever histórico.
  const termsAcc1 = (
    await c.query(
      "select public.record_legal_acceptance('terms_of_use', '0.2-draft', 'account_onboarding', null, $1::jsonb) as r",
      [JSON.stringify({ step: "first" })],
    )
  ).rows[0].r;
  const termsAcc2 = (
    await c.query(
      "select public.record_legal_acceptance('terms_of_use', '0.2-draft', 'account_onboarding', null, $1::jsonb) as r",
      [JSON.stringify({ step: "attempt_overwrite" })],
    )
  ).rows[0].r;
  check("aceite repetido da mesma versão preserva mesmo acceptance_id e accepted_at", termsAcc2, termsAcc1);

  const privacyAcc = (
    await c.query(
      "select public.record_legal_acceptance('privacy_policy', '0.2-draft', 'account_onboarding', null, '{}'::jsonb) as r",
    )
  ).rows[0].r;
  check("privacy_policy 0.2-draft aceito", privacyAcc.document_version, "0.2-draft");

  // Simula evolução de versão ('0.2-draft' aposentada -> '0.3-draft' vigente):
  // o histórico '0.2-draft' permanece intacto e imutável, enquanto novas gravações exigem '0.3-draft'.
  await c.query("reset role");
  const storedMetaBefore = (
    await c.query("select metadata from public.legal_acceptances where id = $1", [termsAcc1.acceptance_id])
  ).rows[0].metadata;
  check("metadata original preservado sem mutação", storedMetaBefore, { step: "first" });

  await expectPgError(
    "update public.legal_acceptances set document_version = 'adulterado' where id = $1",
    [termsAcc1.acceptance_id],
    "42501",
    "trigger legal_acceptances_immutable impede alteração de histórico de aceite",
  );

  await c.query(
    "update private.legal_document_versions set is_current = false, retired_at = now() where document_type = 'terms_of_use' and version = '0.2-draft'",
  );
  await c.query(
    "insert into private.legal_document_versions (document_type, version, is_current) values ('terms_of_use', '0.3-draft', true)",
  );

  await asAuthenticated(F.uidB, "admin-b@x");
  await expectPgError(
    "select public.record_legal_acceptance('terms_of_use', '0.2-draft', 'account_onboarding', null, '{}'::jsonb)",
    [],
    "22023",
    "após publicação de nova versão, versão anterior (0.2-draft) passa a ser rejeitada para novos aceites",
  );
  const v03Acc = (
    await c.query(
      "select public.record_legal_acceptance('terms_of_use', '0.3-draft', 'account_onboarding', null, '{}'::jsonb) as r",
    )
  ).rows[0].r;
  check("nova versão vigente (0.3-draft) é aceita", v03Acc.document_version, "0.3-draft");

  await asAuthenticated(F.uidA, "admin-a@x");
  const historicalStillThere = (
    await c.query(
      "select document_version, metadata from public.legal_acceptances where id = $1",
      [termsAcc1.acceptance_id],
    )
  ).rows[0];
  check("aceite histórico 0.2-draft permanece preservado após rotação de versão", historicalStillThere, {
    document_version: "0.2-draft",
    metadata: { step: "first" },
  });

  // Restaura 0.2-draft como vigente para os demais testes dentro da transação.
  await c.query("reset role");
  await c.query("delete from public.legal_acceptances where id = $1", [v03Acc.acceptance_id]);
  await c.query("delete from private.legal_document_versions where version = '0.3-draft'");
  await c.query(
    "update private.legal_document_versions set is_current = true, retired_at = null where document_type = 'terms_of_use' and version = '0.2-draft'",
  );

  // Compatibilidade entre 0039 (purga definitiva de conexão) e 0040 (legal_acceptances imutável).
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
  check("purga definitiva (0039) conclui com legal_acceptances_immutable ativo", purgeRes.deleted, true);

  await c.query("reset role");
  const preservedAcceptance = (
    await c.query(
      "select document_type, document_version, whatsapp_connection_id from public.legal_acceptances where id = $1",
      [waConsent.acceptance_id],
    )
  ).rows[0];
  check("trilha legal_acceptances preservada com whatsapp_connection_id nulo após purga", preservedAcceptance, {
    document_type: "whatsapp_connection_consent",
    document_version: "0.2-draft",
    whatsapp_connection_id: null,
  });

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
