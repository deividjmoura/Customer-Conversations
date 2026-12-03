import test from "node:test";
import assert from "node:assert/strict";
import {
  PairingError,
  SESSION_MARKERS,
  chatTypeForJid,
  classifyJid,
  decideRestore,
  isConnectionId,
  legacyActionForPath,
  normalizePairingPhone,
  normalizeSendTarget,
  pairingCodeReusable,
  pairingErrorPayload,
  parseConnectionPath,
  parseCredsRegistered,
  resolveAuthDir,
  resolveCloseOutcome,
} from "./multi-session-helpers.js";

const LEGACY_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";

test("isConnectionId aceita UUID e rejeita path traversal", () => {
  assert.equal(isConnectionId(SECOND_ID), true);
  assert.equal(isConnectionId("../../etc"), false);
  assert.equal(isConnectionId(""), false);
  assert.equal(isConnectionId(null), false);
});

test("resolveAuthDir mantém a raiz do volume para a conexão legada", () => {
  assert.equal(resolveAuthDir("/data/auth", LEGACY_ID, LEGACY_ID), "/data/auth");
  assert.equal(resolveAuthDir("/data/auth/", LEGACY_ID, LEGACY_ID), "/data/auth");
});

test("resolveAuthDir isola conexões secundárias em subdiretório próprio", () => {
  assert.equal(resolveAuthDir("/data/auth", SECOND_ID, LEGACY_ID), `/data/auth/connections/${SECOND_ID}`);
  assert.throws(() => resolveAuthDir("/data/auth", "../escape", LEGACY_ID), /invalid_connection_id/);
  assert.throws(() => resolveAuthDir("", SECOND_ID, LEGACY_ID), /invalid_auth_dir/);
});

test("resolveAuthDir adota o diretório irmão do runtime anterior quando a sessão já existe lá", () => {
  const legacySibling = `/data/auth.connections/${SECOND_ID}`;
  // Diretório antigo existe e o canônico não: manter a sessão pareada válida.
  const probeOldOnly = (path) => path === legacySibling;
  assert.equal(resolveAuthDir("/data/auth", SECOND_ID, LEGACY_ID, { probe: probeOldOnly }), legacySibling);
  // Diretório canônico já existe: prevalece o layout novo.
  const probeBoth = () => true;
  assert.equal(
    resolveAuthDir("/data/auth", SECOND_ID, LEGACY_ID, { probe: probeBoth }),
    `/data/auth/connections/${SECOND_ID}`,
  );
  // Nenhum diretório existe (novas conexões): usa o layout canônico.
  const probeNone = () => false;
  assert.equal(
    resolveAuthDir("/data/auth", SECOND_ID, LEGACY_ID, { probe: probeNone }),
    `/data/auth/connections/${SECOND_ID}`,
  );
  // Sem probe disponível (fs indisponível em testes): comportamento canônico.
  assert.equal(resolveAuthDir("/data/auth", SECOND_ID, LEGACY_ID, { probe: null }),
    `/data/auth/connections/${SECOND_ID}`);
});

test("SESSION_MARKERS usa nomes estáveis e não colidentes", () => {
  const names = Object.values(SESSION_MARKERS);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes("session.identity-rejected"));
  assert.ok(names.every((name) => name.startsWith("session.")));
});

test("parseCredsRegistered interpreta creds.json com segurança", () => {
  assert.equal(parseCredsRegistered('{"registered":true}'), true);
  assert.equal(parseCredsRegistered('{"registered":false}'), false);
  assert.equal(parseCredsRegistered('{"me":{}}'), false);
  assert.equal(parseCredsRegistered("not-json"), null);
  assert.equal(parseCredsRegistered(""), null);
  assert.equal(parseCredsRegistered(undefined), null);
});

test("decideRestore nunca restaura sessão sem credenciais válidas", () => {
  assert.deepEqual(
    decideRestore({ hasCredentials: false, registered: false }),
    { restore: false, reason: "missing_credentials" },
  );
  assert.deepEqual(
    decideRestore({ hasCredentials: true, registered: false }),
    { restore: false, reason: "unregistered_credentials" },
  );
  // creds ilegível em conexão secundária não é prova de sessão válida
  assert.deepEqual(
    decideRestore({ hasCredentials: true, registered: null, legacy: false }),
    { restore: false, reason: "unregistered_credentials" },
  );
  // ... mas não derruba o número principal legado
  assert.equal(
    decideRestore({ hasCredentials: true, registered: null, legacy: true }).restore,
    true,
  );
});

test("decideRestore respeita desconexão explícita, logout e auto_connect", () => {
  const base = { hasCredentials: true, registered: true };
  assert.deepEqual(decideRestore({ ...base, disabled: true }), {
    restore: false,
    reason: "explicitly_disconnected",
  });
  assert.deepEqual(decideRestore({ ...base, loggedOut: true }), {
    restore: false,
    reason: "logged_out_needs_pairing",
  });
  assert.deepEqual(decideRestore({ ...base, identityRejected: true }), {
    restore: false,
    reason: "identity_mismatch",
  });
  assert.deepEqual(decideRestore({ ...base, autoConnect: false }), {
    restore: false,
    reason: "auto_connect_disabled",
  });
  assert.deepEqual(decideRestore(base), { restore: true, reason: "credentials_registered" });
});

test("parseConnectionPath expõe apenas ações conhecidas por conexão", () => {
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}/pairing`), {
    connectionId: SECOND_ID,
    action: "pairing",
  });
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}`), {
    connectionId: SECOND_ID,
    action: null,
  });
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}/disconnect/`), {
    connectionId: SECOND_ID,
    action: "disconnect",
  });
  assert.equal(parseConnectionPath(`/connections/${SECOND_ID}/drop-table`), null);
  assert.equal(parseConnectionPath("/connections/../secret/status"), null);
  assert.equal(parseConnectionPath("/pairing"), null);
  // Ação de envio (integração de produção) é válida por conexão.
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}/send`), {
    connectionId: SECOND_ID,
    action: "send",
  });
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}/delete-registration`), {
    connectionId: SECOND_ID,
    action: "delete-registration",
  });
});

test("legacyActionForPath mantém compatibilidade das rotas antigas", () => {
  assert.equal(legacyActionForPath("/pairing"), "pairing");
  assert.equal(legacyActionForPath("/status"), "status");
  assert.equal(legacyActionForPath("/reconnect"), "reconnect");
  assert.equal(legacyActionForPath("/disconnect"), "disconnect");
  assert.equal(legacyActionForPath("/reset"), "reset");
  assert.equal(legacyActionForPath("/health"), null);
});

test("normalizePairingPhone valida DDI e rejeita lixo", () => {
  assert.deepEqual(normalizePairingPhone("+55 47 99220-9877"), {
    ok: true,
    phone: "5547992209877",
  });
  assert.equal(normalizePairingPhone("47992209877").ok, true);
  assert.equal(normalizePairingPhone("123").ok, false);
  assert.equal(normalizePairingPhone("+0123456789").ok, false);
  assert.equal(normalizePairingPhone(null).ok, false);
});

test("pairingCodeReusable reutiliza código apenas dentro do cooldown", () => {
  const now = 1_000_000;
  const state = {
    phone: "5547992209877",
    code: "ABCD-1234",
    generatedAt: now - 10_000,
    expiresAt: now + 50_000,
  };
  assert.deepEqual(pairingCodeReusable({ state, phone: state.phone, now, cooldownMs: 45_000 }), {
    code: "ABCD-1234",
    expiresInSeconds: 50,
  });
  // outro telefone nunca reaproveita
  assert.equal(
    pairingCodeReusable({ state, phone: "5547996162721", now, cooldownMs: 45_000 }),
    null,
  );
  // expirado
  assert.equal(
    pairingCodeReusable({ state: { ...state, expiresAt: now - 1 }, phone: state.phone, now, cooldownMs: 45_000 }),
    null,
  );
  // cooldown esgotado: precisa pedir um código novo
  assert.equal(
    pairingCodeReusable({ state: { ...state, generatedAt: now - 50_000 }, phone: state.phone, now, cooldownMs: 45_000 }),
    null,
  );
});

test("resolveCloseOutcome limpa apenas estado parcial não registrado", () => {
  const partial = resolveCloseOutcome({ statusCode: 401, registered: false, attempts: 0, maxAttempts: 8 });
  assert.equal(partial.shouldResetPartial, true);
  assert.equal(partial.status, "pending");
  assert.equal(partial.reconnect, false);

  const businessPairingRejected = resolveCloseOutcome({
    statusCode: 516,
    registered: false,
    attempts: 0,
    maxAttempts: 8,
  });
  assert.equal(businessPairingRejected.shouldResetPartial, false);
  assert.equal(businessPairingRejected.status, "disconnected");
  // O runtime trata 516 antes deste helper, marca error/disabled e preserva auth.

  const loggedOut = resolveCloseOutcome({ statusCode: 401, registered: true, loggedOut: true, attempts: 0, maxAttempts: 8 });
  assert.equal(loggedOut.status, "error");
  assert.equal(loggedOut.reconnect, false);

  const transient = resolveCloseOutcome({ statusCode: 428, registered: true, attempts: 2, maxAttempts: 8 });
  assert.equal(transient.status, "disconnected");
  assert.equal(transient.reconnect, true);

  const exhausted = resolveCloseOutcome({ statusCode: 428, registered: true, attempts: 8, maxAttempts: 8 });
  assert.equal(exhausted.status, "error");
  assert.equal(exhausted.reconnect, false);

  const stopping = resolveCloseOutcome({ statusCode: 428, registered: true, attempts: 1, maxAttempts: 8, stopping: true });
  assert.equal(stopping.reconnect, false);
  assert.equal(stopping.status, "disconnected");
});

test("pairingErrorPayload preserva status e código para a interface", () => {
  const { status, payload } = pairingErrorPayload(
    new PairingError("session_already_registered", "Já registrado", 409),
  );
  assert.equal(status, 409);
  assert.equal(payload.code, "session_already_registered");
  assert.equal(payload.error, "Já registrado");

  const unknown = pairingErrorPayload(new Error("boom"));
  assert.equal(unknown.status, 500);
  assert.equal(unknown.payload.code, "pairing_failed");
});

test("marcadores de sessão têm nomes estáveis", () => {
  assert.equal(SESSION_MARKERS.disabled, "session.disabled");
  assert.equal(SESSION_MARKERS.loggedOut, "session.logged-out");
});

test("parseConnectionPath reconhece a rota send-media por conexão", () => {
  assert.deepEqual(parseConnectionPath(`/connections/${SECOND_ID}/send-media`), {
    connectionId: SECOND_ID,
    action: "send-media",
  });
});


test("classifyJid classifica destinos canônicos e rejeita status@broadcast", () => {
  assert.equal(classifyJid("5547991234567@s.whatsapp.net"), "individual");
  assert.equal(classifyJid("120363000000000@g.us"), "group");
  assert.equal(classifyJid("5547991234567@broadcast"), "broadcast");
  assert.equal(classifyJid("status@broadcast"), null);
  assert.equal(classifyJid("nao-é-jid"), null);
  assert.equal(classifyJid(""), null);
  assert.equal(classifyJid(123), null);
});

test("chatTypeForJid mapeia para o contrato de ingestão (direct/group/broadcast)", () => {
  assert.equal(chatTypeForJid("5547991234567@s.whatsapp.net"), "direct");
  assert.equal(chatTypeForJid("120363000000000@g.us"), "group");
  assert.equal(chatTypeForJid("5547991234567@broadcast"), "broadcast");
});

test("normalizeSendTarget aceita telefone, JID tipado e rejeita inconsistências", () => {
  // Telefone individual (legado).
  assert.deepEqual(normalizeSendTarget("5547991234567"), {
    type: "individual",
    jid: "5547991234567@s.whatsapp.net",
    phone: "5547991234567",
  });
  // Objeto com JID de grupo.
  assert.deepEqual(normalizeSendTarget({ jid: "120363000000000@g.us" }), {
    type: "group",
    jid: "120363000000000@g.us",
  });
  // Objeto com JID de lista de transmissão.
  assert.deepEqual(normalizeSendTarget({ jid: "5547991234567@broadcast" }), {
    type: "broadcast",
    jid: "5547991234567@broadcast",
  });
  // Objeto individual com telefone.
  assert.deepEqual(normalizeSendTarget({ type: "individual", phone: "5547991234567" }), {
    type: "individual",
    jid: "5547991234567@s.whatsapp.net",
    phone: "5547991234567",
  });
  // Tipo declarado incoerente com o JID: manipulação de payload.
  assert.equal(normalizeSendTarget({ type: "group", jid: "5547991234567@s.whatsapp.net" }), null);
  // status@broadcast não é destino de envio.
  assert.equal(normalizeSendTarget({ jid: "status@broadcast" }), null);
  // Telefone inválido.
  assert.equal(normalizeSendTarget("123"), null);
  assert.equal(normalizeSendTarget({}), null);
  assert.equal(normalizeSendTarget(null), null);
});
