import assert from "node:assert/strict";
import { Client } from "pg";

const F = JSON.parse(process.env.FIXTURE);
const c = new Client({
  host: "127.0.0.1",
  port: 55432,
  user: "user",
  database: process.env.CC_AUDIT_DB ?? "cc_audit",
});

let passed = 0;

function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`[PASS] ${name}`);
  passed += 1;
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

async function asAnon() {
  await c.query("reset role");
  await c.query("set local role anon");
  await c.query("select set_config('request.jwt.claims', '{}', true)");
}

await c.connect();

try {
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
        role: "admin",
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

  // 3. Repetir o fluxo de provisionamento/cadastro é idempotente: zero organizações ou perfis duplicados.
  const orgCountAfterConfirm = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  await asAuthenticated(uidUnconfirmed, "novo@cliente.com.br");
  const repeatResult = (
    await c.query("select public.provision_authenticated_account('Outro Nome', 'Outra Empresa', null) as r")
  ).rows[0].r;
  check("repetição retorna mesma organização", repeatResult.organization_id, createdProfile.organization_id);
  check("repetição informa created_organization=false", repeatResult.created_organization, false);
  await c.query("reset role");
  check(
    "nenhuma organização duplicada após repetição",
    (await c.query("select count(*)::int as n from public.organizations")).rows[0].n,
    orgCountAfterConfirm,
  );

  // 4. Privilégios mínimos: anon não acessa convites/aceites; authenticated não lê token_hash nem faz INSERT direto.
  await asAnon();
  await expectPgError("select * from public.organization_invitations", [], "42501", "anon não lê convites");
  await expectPgError("select * from public.legal_acceptances", [], "42501", "anon não lê aceites");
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
    `insert into public.legal_acceptances (user_id, organization_id, document_type, document_version, acceptance_scope)
     values ($1, $2, 'terms_of_use', '0.2-draft', 'account_signup')`,
    [F.uidA, F.orgA],
    "42501",
    "authenticated não faz INSERT direto em legal_acceptances",
  );

  // 5. Convites multi-tenant: admin da Org A convida membro; membro vincula-se à Org A após confirmar e-mail.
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
    [uidWrongEmail, JSON.stringify({ invite_token: inviteOut.invite_token })],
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

  // Convidado legítimo confirma o e-mail e entra exatamente na Org A como 'member', sem nova organização.
  await c.query("reset role");
  const orgCountBeforeInviteJoin = (await c.query("select count(*)::int as n from public.organizations")).rows[0].n;
  const uidInvited = "55555555-5555-4555-8555-555555555555";
  await c.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
     values ($1, 'membro@orga.com.br', null, $2::jsonb)`,
    [uidInvited, JSON.stringify({ full_name: "Carlos Membro", invite_token: inviteOut.invite_token })],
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

  // Membro não-admin não pode emitir convites nem registrar consentimento administrativo de conexão WhatsApp.
  await asAuthenticated(uidInvited, "membro@orga.com.br");
  await expectPgError(
    "select public.create_organization_invitation('outro@orga.com.br', 'member')",
    [],
    "42501",
    "membro comum não emite convites",
  );
  await expectPgError(
    "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, '{}'::jsonb)",
    [F.connA],
    "42501",
    "membro comum não registra consentimento de pareamento WhatsApp",
  );

  // 6. Token expirado de convite é rejeitado.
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
    [uidExpired, JSON.stringify({ invite_token: expiredInvite.invite_token })],
  );
  await asAuthenticated(uidExpired, "expirado@orga.com.br");
  await expectPgError(
    "select public.provision_authenticated_account('Expirado', null, $1)",
    [expiredInvite.invite_token],
    "42501",
    "convite expirado é rejeitado",
  );

  // 7. Consentimento de pareamento WhatsApp valida admin + conexão do próprio tenant e bloqueia cross-tenant.
  await asAuthenticated(F.uidA, "admin-a@x");
  await expectPgError(
    "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, '{}'::jsonb)",
    [F.connB],
    "42501",
    "Admin A não grava consentimento para conexão WhatsApp da Org B",
  );
  const waConsent = (
    await c.query(
      "select public.record_legal_acceptance('whatsapp_connection_consent', '0.2-draft', 'whatsapp_pairing', $1, $2::jsonb) as r",
      [F.connA, JSON.stringify({ account_authorized: true, baileys_acknowledged: true })],
    )
  ).rows[0].r;
  check("consentimento WhatsApp registrado para conexão própria", waConsent.document_type, "whatsapp_connection_consent");

  // Admin B não enxerga registros de aceite da Org A.
  await asAuthenticated(F.uidB, "admin-b@x");
  check(
    "Admin B não lê aceites legais da Org A",
    (await c.query("select id from public.legal_acceptances where organization_id = $1", [F.orgA])).rowCount,
    0,
  );

  await c.query("rollback");
  console.log(`\n=== AUTH PROVISIONING & CONSENT AUDIT: ${passed} passed ===`);
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
