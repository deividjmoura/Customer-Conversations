const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const INVITE_TOKEN_REGEX = /^[0-9a-f]{32,128}$/i;

export type EmailValidationResult =
  | { ok: true; email: string }
  | { ok: false; error: string };

/**
 * Normaliza e valida endereço de e-mail para autenticação sem revelar
 * existência de conta.
 */
export function normalizeAndValidateEmail(raw: unknown): EmailValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Informe um endereço de e-mail válido." };
  }

  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { ok: false, error: "Informe seu endereço de e-mail." };
  }

  if (normalized.length > 254 || normalized.includes("..")) {
    return { ok: false, error: "Informe um endereço de e-mail válido." };
  }

  const [localPart, domainPart, ...extra] = normalized.split("@");
  if (
    extra.length > 0 ||
    !localPart ||
    !domainPart ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    !EMAIL_REGEX.test(normalized)
  ) {
    return { ok: false, error: "Informe um endereço de e-mail válido." };
  }

  return { ok: true, email: normalized };
}

/**
 * Sanitiza campos opcionais de configuração do negócio (nunca usados como
 * credencial ou identificador de tenant).
 */
export function sanitizeOptionalLabel(raw: unknown, maxLength = 120): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength);
}

/**
 * Valida formato sintático de token de convite sem registrá-lo em logs.
 */
export function normalizeInviteToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  return INVITE_TOKEN_REGEX.test(trimmed) ? trimmed : null;
}
