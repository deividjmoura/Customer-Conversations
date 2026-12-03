/**
 * Converte mensagens técnicas do Supabase Auth e códigos de callback
 * em mensagens seguras em pt-BR, sem expor detalhes internos nem permitir
 * enumeração de usuários.
 */
export function formatAuthError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";

  const normalized = raw.trim().toLowerCase();
  if (!normalized) return "Não foi possível entrar. Tente novamente.";

  if (
    normalized.includes("otp_expired") ||
    normalized.includes("token has expired") ||
    normalized.includes("email link is invalid or has expired") ||
    normalized.includes("flow_state_expired") ||
    normalized.includes("flow state has expired")
  ) {
    return "Este link de acesso expirou ou já foi utilizado. Solicite um novo link por e-mail.";
  }

  if (
    normalized.includes("pkce") ||
    normalized.includes("code verifier") ||
    normalized.includes("bad_code_verifier")
  ) {
    return "Abra o link mágico no mesmo navegador em que solicitou o acesso ou peça um novo link.";
  }

  if (
    normalized.includes("invalid login credentials") ||
    normalized.includes("invalid_credentials") ||
    normalized.includes("invalid email or password")
  ) {
    return "E-mail ou senha incorretos.";
  }

  if (normalized.includes("email not confirmed") || normalized.includes("email_not_confirmed")) {
    return "Confirme seu endereço de e-mail antes de entrar.";
  }

  if (
    normalized.includes("invalid_or_expired_invitation")
  ) {
    return "Este convite é inválido, expirou ou pertence a outro endereço de e-mail.";
  }

  if (normalized.includes("user_already_in_organization")) {
    return "Sua conta já está vinculada a uma organização e não pode aceitar convite de outro ambiente.";
  }

  if (
    normalized.includes("too many requests") ||
    normalized.includes("rate limit") ||
    normalized.includes("over_request_rate_limit") ||
    normalized.includes("over_email_send_rate_limit") ||
    normalized.includes("for security purposes, you can only request this after")
  ) {
    return "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
  }

  if (
    normalized.includes("unable to validate email address") ||
    normalized.includes("invalid email")
  ) {
    return "Informe um endereço de e-mail válido.";
  }

  if (
    normalized.includes("failed to fetch") ||
    normalized.includes("networkerror") ||
    normalized.includes("network request failed")
  ) {
    return "Falha de conexão com o servidor. Verifique sua internet e tente novamente.";
  }

  return raw.trim();
}

export type CallbackErrorCode =
  | "link_expired"
  | "same_browser_required"
  | "invalid_invitation"
  | "already_in_organization"
  | "auth_failed";

export function describeCallbackErrorCode(
  code: string | null | undefined,
): { title: string; message: string; tone: "warning" | "danger" } | null {
  switch (code) {
    case "link_expired":
      return {
        tone: "warning",
        title: "Link de acesso expirado ou já utilizado",
        message:
          "Cada link mágico funciona uma única vez e expira por segurança. Informe seu e-mail abaixo para receber um novo link.",
      };
    case "same_browser_required":
      return {
        tone: "warning",
        title: "Confirme no mesmo navegador",
        message:
          "Por proteção contra interceptação (PKCE), abra o link no mesmo navegador onde pediu o acesso ou solicite um novo link neste dispositivo.",
      };
    case "invalid_invitation":
      return {
        tone: "danger",
        title: "Convite inválido ou expirado",
        message:
          "Não foi possível concluir o vínculo do convite. Confirme se você usou o mesmo e-mail convidado ou peça um novo convite ao administrador.",
      };
    case "already_in_organization":
      return {
        tone: "warning",
        title: "Conta já vinculada a uma organização",
        message:
          "Seu e-mail já pertence a uma organização ativa. Entre normalmente para acessar seu ambiente atual.",
      };
    case "auth_failed":
      return {
        tone: "danger",
        title: "Não foi possível validar o acesso",
        message:
          "Ocorreu uma falha ao confirmar o link de autenticação. Solicite um novo link por e-mail.",
      };
    default:
      return null;
  }
}

/**
 * Detecta erro do Supabase GoTrue quando `shouldCreateUser: false` é chamado
 * para um e-mail que ainda não possui cadastro — tratado silenciosamente no
 * servidor para evitar enumeração pública de contas.
 */
export function isUserNotRegisteredOtpError(error: unknown): boolean {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
  const normalized = raw.trim().toLowerCase();
  return (
    normalized.includes("signups not allowed for otp") ||
    normalized.includes("otp_disabled") ||
    normalized.includes("user not found")
  );
}
