// Regras puras de suporte a múltiplas conexões WhatsApp no mesmo serviço.
// Nenhuma função aqui abre socket, lê arquivos ou chama o Supabase: tudo é
// calculado a partir de valores já carregados, para poder ser testado sem
// infraestrutura (ver multi-session-helpers.test.js).
//
// Objetivos:
// - isolar o diretório de autenticação de cada conexão;
// - nunca restaurar automaticamente uma sessão sem credenciais válidas;
// - nunca restaurar uma conexão desconectada explicitamente ou invalidada;
// - impedir duas inicializações/pareamentos simultâneos da mesma conexão;
// - expor rotas por conexão sem quebrar as rotas legadas de conexão única.

export const CONNECTION_ACTIONS = ["pairing", "status", "reconnect", "disconnect", "reset", "send", "send-media", "delete-registration", "purge", "read-messages"];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Marcadores persistidos no volume, ao lado das credenciais da sessão. */
export const SESSION_MARKERS = {
  /** Desconexão explícita pelo usuário: não reconectar nem no boot. */
  disabled: "session.disabled",
  /** WhatsApp invalidou a sessão (logout): exige novo pareamento. */
  loggedOut: "session.logged-out",
  /** Sessão autenticada com telefone diferente do cadastrado: não insistir. */
  identityRejected: "session.identity-rejected",
  /** Sessão corrompida (ex.: repetidos erros 500 badSession): exige intervenção. */
  corrupted: "session.corrupted",
};

export function isConnectionId(value) {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

/**
 * Valida e normaliza o telefone usado no pareamento.
 * Retorna `{ ok: true, phone }` ou `{ ok: false, error }`.
 */
export function normalizePairingPhone(value) {
  if (value === null || value === undefined) {
    return { ok: false, error: "Informe um telefone válido com DDD e código do país." };
  }
  const digits = String(value).replace(/\D/g, "");
  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    return { ok: false, error: "Informe um telefone válido com DDD e código do país." };
  }
  return { ok: true, phone: digits };
}

/**
 * Diretório de autenticação de uma conexão.
 *
 * A conexão legada (`WHATSAPP_CONNECTION_ID`) mantém exatamente o diretório
 * atual do volume. Mover ou recriar esse diretório quebraria a sessão do
 * número principal; por isso ele é o único que usa a raiz do volume.
 * Conexões adicionais ficam em subdiretórios isolados por UUID.
 */
export function resolveAuthDir(baseDir, connectionId, legacyConnectionId = null, { probe = null } = {}) {
  if (!isConnectionId(connectionId)) {
    throw new Error("invalid_connection_id");
  }
  const base = String(baseDir || "").replace(/\/+$/, "");
  if (!base) throw new Error("invalid_auth_dir");
  if (legacyConnectionId && connectionId === legacyConnectionId) return base;
  // Diretório canônico isolado para conexões adicionais.
  const canonical = `${base}/connections/${connectionId}`;
  // Compatibilidade com o runtime de produção anterior: conexões adicionais
  // eram guardadas em `${base}.connections/<id>` (irmão do volume, sem barra).
  // Se esse diretório já existe (sessão secundária pareada antes da
  // atualização) e o canônico não, adotamos o caminho existente: a sessão
  // pareada continua válida em vez de aparecer como "sem credenciais".
  const legacySibling = `${base}.connections/${connectionId}`;
  if (typeof probe === "function" && probe(legacySibling) && !probe(canonical)) {
    return legacySibling;
  }
  return canonical;
}

/**
 * Todos os diretórios de sessão que podem pertencer a uma conexão ADICIONAL:
 * o canônico (`<base>/connections/<id>`) e o irmão legado
 * (`<base>.connections/<id>`). Usado pela exclusão definitiva, que precisa
 * apagar ambos independentemente de qual está em uso. Nunca devolve a raiz
 * do volume: a conexão principal é recusada aqui.
 */
export function connectionAuthDirCandidates(baseDir, connectionId, legacyConnectionId = null) {
  if (!isConnectionId(connectionId)) throw new Error("invalid_connection_id");
  const base = String(baseDir || "").replace(/\/+$/, "");
  if (!base) throw new Error("invalid_auth_dir");
  if (legacyConnectionId && connectionId === legacyConnectionId) {
    throw new Error("primary_connection_protected");
  }
  return [`${base}/connections/${connectionId}`, `${base}.connections/${connectionId}`];
}

/**
 * Lê o campo `registered` de um arquivo creds.json.
 * Retorna `true`, `false` ou `null` quando o conteúdo é inválido/ilegível.
 */
export function parseCredsRegistered(rawText) {
  if (typeof rawText !== "string" || rawText.trim() === "") return null;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.registered === true) return true;
    if (parsed.registered === false) return false;
    return false;
  } catch {
    return null;
  }
}

/**
 * Decide se uma sessão deve ser restaurada automaticamente no boot.
 *
 * Regras (qualquer uma delas bloqueia a restauração):
 * - desconexão explícita (`session.disabled`);
 * - logout do WhatsApp (`session.logged-out`);
 * - `auto_connect = false` no banco;
 * - ausência de credenciais no volume;
 * - sessão ainda não registrada (pareamento incompleto).
 *
 * `registered === null` significa creds.json ilegível. Para a conexão legada
 * confiamos na presença do arquivo (preserva o número principal); para as
 * demais, exigimos leitura explícita de `registered: true`.
 */
export function decideRestore({
  autoConnect = true,
  hasCredentials = false,
  registered = null,
  disabled = false,
  loggedOut = false,
  identityRejected = false,
  corrupted = false,
  legacy = false,
}) {
  if (disabled) return { restore: false, reason: "explicitly_disconnected" };
  if (loggedOut) return { restore: false, reason: "logged_out_needs_pairing" };
  if (identityRejected) return { restore: false, reason: "identity_mismatch" };
  if (corrupted) return { restore: false, reason: "corrupted_session" };
  if (autoConnect === false) return { restore: false, reason: "auto_connect_disabled" };
  if (!hasCredentials) return { restore: false, reason: "missing_credentials" };
  if (registered === true) return { restore: true, reason: "credentials_registered" };
  if (registered === null && legacy) return { restore: true, reason: "legacy_credentials_present" };
  return { restore: false, reason: "unregistered_credentials" };
}

/** Extrai `{ connectionId, action }` de `/connections/<uuid>[/<action>]`. */
export function parseConnectionPath(pathname) {
  const match = /^\/connections\/([^/]+)(?:\/([^/]+))?\/?$/.exec(String(pathname || ""));
  if (!match) return null;
  const connectionId = match[1];
  if (!isConnectionId(connectionId)) return null;
  const action = match[2] ?? null;
  if (action !== null && !CONNECTION_ACTIONS.includes(action)) return null;
  return { connectionId, action };
}

const LEGACY_ACTIONS = {
  "/pairing": "pairing",
  "/status": "status",
  "/reconnect": "reconnect",
  "/disconnect": "disconnect",
  "/reset": "reset",
};

/** Mapeia as rotas legadas de conexão única. */
export function legacyActionForPath(pathname) {
  return LEGACY_ACTIONS[String(pathname || "")] ?? null;
}

/**
 * Reaproveita o código de pareamento apenas quando ele ainda é válido para o
 * mesmo telefone, dentro da janela de cooldown e sem expirar.
 * Gerar um segundo código antes do cooldown invalida o código que o usuário
 * está digitando no celular.
 */
export function pairingCodeReusable({ state, phone, now, cooldownMs }) {
  if (!state || !phone) return null;
  if (state.phone !== phone) return null;
  if (!Number.isFinite(state.expiresAt) || state.expiresAt <= now) return null;
  if (!Number.isFinite(state.generatedAt) || now - state.generatedAt >= cooldownMs) return null;
  return {
    code: state.code,
    expiresInSeconds: Math.max(1, Math.ceil((state.expiresAt - now) / 1000)),
  };
}

/**
 * Resultado de um fechamento de socket, usado para decidir status e retry.
 * Mantém as regras de lifecycle.js, adicionando o caso de sessão não
 * registrada cujo estado parcial precisa ser limpo.
 */
export function resolveCloseOutcome({
  statusCode,
  registered,
  loggedOut,
  identityRejected,
  corrupted = false,
  attempts,
  stopping,
  maxAttempts,
  resetStatusCode = [401, 408],
}) {
  const shouldResetPartial = registered !== true && resetStatusCode.includes(statusCode);
  const outcome = {
    shouldResetPartial,
    loggedOut: Boolean(loggedOut),
    identityRejected: Boolean(identityRejected),
    corrupted: Boolean(corrupted),
    status: "disconnected",
    reconnect: false,
  };
  if (shouldResetPartial) {
    outcome.status = "pending";
    outcome.reconnect = false;
    return outcome;
  }
  if (loggedOut || identityRejected || corrupted) {
    outcome.status = "error";
    return outcome;
  }
  outcome.reconnect =
    !stopping && !loggedOut && !identityRejected && !corrupted && attempts < maxAttempts;
  if (!outcome.reconnect && !stopping) outcome.status = "error";
  return outcome;
}

/** Converte falhas de pareamento em respostas HTTP específicas e úteis. */
export class PairingError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.name = "PairingError";
    this.code = code;
    this.status = status;
  }
}

export function pairingErrorPayload(error) {
  if (error instanceof PairingError) {
    const details = error.details && typeof error.details === "object" ? error.details : null;
    return { status: error.status, payload: { error: error.message, code: error.code, ...(details ?? {}) } };
  }
  return {
    status: 500,
    payload: { error: "Não foi possível concluir a operação de pareamento.", code: "pairing_failed" },
  };
}

// ---------------------------------------------------------------------------
// Destinos de envio tipados (individual | group | broadcast).
// Regras puras portadas da branch #88 (outbox), sem dependência de outbox,
// socket, banco ou timers — o runtime #87 (WAL/recibos) usa estas funções para
// validar e normalizar o destino antes do disparo. `status@broadcast` nunca é
// um destino de envio.
// ---------------------------------------------------------------------------

/** Tipos de destino de envio aceitos (contrato compartilhado com a RPC). */
export const SEND_TARGET_TYPES = Object.freeze(["individual", "group", "broadcast"]);

const DIRECT_JID = /^[1-9][0-9]{7,14}@s\.whatsapp\.net$/;
const GROUP_JID = /^[0-9-]+@g\.us$/;
const BROADCAST_JID = /^[0-9-]+@broadcast$/;

/** Classifica um JID canônico no tipo de conversa correspondente. */
export function classifyJid(jid) {
  if (typeof jid !== "string") return null;
  if (DIRECT_JID.test(jid)) return "individual";
  if (GROUP_JID.test(jid)) return "group";
  if (BROADCAST_JID.test(jid)) return "broadcast";
  return null;
}

/** Tipo de conversa (contrato de ingestão) derivado do JID de destino. */
export function chatTypeForJid(jid) {
  const type = classifyJid(jid);
  if (type === "group") return "group";
  if (type === "broadcast") return "broadcast";
  return "direct";
}

/**
 * Normaliza o destino de envio recebido do HTTP para a forma canônica
 * `{ type, jid, phone? }` ou devolve `null` quando inválido.
 *
 * Aceita: string de telefone (individual), objeto `{ jid }` (qualquer tipo)
 * ou objeto `{ type, phone }` (individual). O tipo declarado deve ser
 * coerente com o JID — um "group" com JID de telefone é manipulação de
 * payload e é rejeitado.
 */
export function normalizeSendTarget(target) {
  if (typeof target === "string") {
    const digits = target.replace(/\D/g, "");
    if (!/^[1-9][0-9]{9,14}$/.test(digits)) return null;
    return { type: "individual", jid: `${digits}@s.whatsapp.net`, phone: digits };
  }
  if (!target || typeof target !== "object") return null;

  const jid = typeof target.jid === "string" ? target.jid.trim() : "";
  if (jid) {
    const derived = classifyJid(jid);
    if (!derived) return null;
    const type = target.type ?? derived;
    if (!SEND_TARGET_TYPES.includes(type)) return null;
    // O tipo declarado precisa ser coerente com o JID.
    if (type !== derived) return null;
    if (type === "individual") {
      return { type, jid, phone: jid.split("@")[0] };
    }
    return { type, jid };
  }

  if (target.type === "individual") {
    const digits = String(target.phone ?? "").replace(/\D/g, "");
    if (!/^[1-9][0-9]{9,14}$/.test(digits)) return null;
    return { type: "individual", jid: `${digits}@s.whatsapp.net`, phone: digits };
  }
  return null;
}
