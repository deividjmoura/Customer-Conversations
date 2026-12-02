// Regras puras do gatilho de respostas rápidas no campo de mensagem.
//
// Regras de produto:
// - "/" só abre as sugestões no começo do campo ou depois de espaço/quebra
//   de linha, então URLs (`https://...`), caminhos (`a/b`) e textos comuns
//   (`10/12`) nunca ativam o gatilho por engano;
// - a consulta aceita apenas caracteres de um atalho (`A-Za-z0-9_.-`);
// - selecionar uma sugestão apenas preenche o campo — nunca envia;
// - Escape fecha as sugestões (tratado no componente).

export interface QuickReplyTrigger {
  /** Texto digitado após a barra (pode ser vazio). */
  query: string;
  /** Índice da barra. */
  start: number;
  /** Posição do cursor no momento da detecção. */
  end: number;
}

const QUERY_PATTERN = /^[A-Za-z0-9_.-]*$/;

export function detectQuickReplyTrigger(text: string, caret: number): QuickReplyTrigger | null {
  const value = typeof text === "string" ? text : "";
  const position = Math.max(0, Math.min(Number.isFinite(caret) ? caret : value.length, value.length));
  const before = value.slice(0, position);
  const slash = before.lastIndexOf("/");
  if (slash < 0) return null;

  // A barra precisa iniciar o campo ou seguir um espaço/quebra de linha.
  if (slash > 0 && !/\s/.test(before[slash - 1])) return null;

  const query = before.slice(slash + 1);
  if (!QUERY_PATTERN.test(query)) return null;

  return { query, start: slash, end: position };
}

export interface QuickReplyCandidate {
  shortcut: string;
  content: string;
}

/**
 * Filtra por prefixo do atalho e, como alternativa, por trecho do conteúdo.
 * A ordem é determinística (prefixo primeiro, depois ordem alfabética).
 */
export function filterQuickReplies<T extends QuickReplyCandidate>(
  replies: T[],
  query: string,
  limit = 6,
): T[] {
  const normalized = String(query ?? "").trim().toLowerCase();
  const items = (Array.isArray(replies) ? replies : []).filter(
    (reply) => Boolean(reply?.shortcut) && typeof reply?.content === "string",
  );
  if (!normalized) {
    return items
      .slice()
      .sort((a, b) => a.shortcut.localeCompare(b.shortcut, "pt-BR"))
      .slice(0, limit);
  }

  const prefix: T[] = [];
  const contains: T[] = [];
  for (const reply of items) {
    const shortcut = reply.shortcut.toLowerCase();
    if (shortcut.startsWith(normalized)) prefix.push(reply);
    else if (shortcut.includes(normalized) || reply.content.toLowerCase().includes(normalized)) {
      contains.push(reply);
    }
  }
  return [...prefix, ...contains]
    .sort((a, b) => a.shortcut.localeCompare(b.shortcut, "pt-BR"))
    .slice(0, limit);
}

/**
 * Substitui o gatilho pelo conteúdo da resposta rápida.
 * O cursor vai para o fim do texto inserido; nada é enviado.
 */
export function applyQuickReply(
  text: string,
  trigger: QuickReplyTrigger,
  content: string,
): { text: string; caret: number } {
  const value = typeof text === "string" ? text : "";
  const start = Math.max(0, Math.min(trigger.start, value.length));
  const end = Math.max(start, Math.min(trigger.end, value.length));
  const replacement = String(content ?? "");
  const rest = value.slice(end);
  // Só insere espaço quando o texto continua com palavra/número; pontuação
  // (",", ".", "!", etc.) deve permanecer colada.
  const needsSpace = rest.length > 0 && /^[\p{L}\p{N}]/u.test(rest) && !/\s$/.test(replacement);
  const nextText = `${value.slice(0, start)}${replacement}${needsSpace ? " " : ""}${rest}`;
  return { text: nextText, caret: start + replacement.length + (needsSpace ? 1 : 0) };
}

export interface QuickReplyInput {
  shortcut: string;
  content: string;
}

export function validateQuickReplyInput({ shortcut, content }: QuickReplyInput): {
  ok: boolean;
  error?: string;
} {
  const cleanShortcut = String(shortcut ?? "").trim();
  const cleanContent = String(content ?? "").trim();
  if (!cleanShortcut) return { ok: false, error: "Informe um atalho." };
  if (cleanShortcut.length > 40) return { ok: false, error: "O atalho deve ter no máximo 40 caracteres." };
  if (!/^[A-Za-z0-9_.-]+$/.test(cleanShortcut)) {
    return { ok: false, error: "Use apenas letras, números, ponto, hífen ou sublinhado no atalho." };
  }
  if (!cleanContent) return { ok: false, error: "Informe o texto da resposta rápida." };
  if (cleanContent.length > 2000) return { ok: false, error: "A resposta deve ter no máximo 2000 caracteres." };
  return { ok: true };
}
