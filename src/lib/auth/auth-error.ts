const FALLBACK = "Não foi possível entrar. Tente novamente.";

export type CallbackErrorCode =
  | "link_expired"
  | "same_browser_required"
  | "invalid_invitation"
  | "already_in_organization"
  | "legal_consent_required"
  | "provisioning_failed"
  | "auth_failed";

export function describeCallbackErrorCode(
  code: string | null | undefined,
): { title: string; message: string; tone: "warning" | "danger" } | null {
  switch (code) {
    case "link_expired":
      return {
        title: "Link de acesso expirado ou já utilizado",
        message:
          "Por segurança, cada link de acesso vale por tempo limitado e funciona uma única vez. Informe seu e-mail abaixo para receber um novo link.",
        tone: "warning",
      };
    case "same_browser_required":
      return {
        title: "Abra o link no mesmo navegador em que solicitou o acesso",
        message:
          "Para concluir a verificação de segurança (PKCE), solicite um novo link abaixo e abra-o neste mesmo dispositivo e navegador.",
        tone: "warning",
      };
    case "invalid_invitation":
      return {
        title: "Convite inválido, revogado ou expirado",
        message:
          "Não foi possível vincular sua conta ao convite informado. Solicite um novo convite ao administrador da organização ou utilize o mesmo e-mail convidado.",
        tone: "danger",
      };
    case "already_in_organization":
      return {
        title: "Conta já vinculada a outra organização",
        message:
          "Este endereço de e-mail já pertence a uma organização ativa e não pode ser associado a outro espaço por convite.",
        tone: "danger",
      };
    case "legal_consent_required":
      return {
        title: "Aceite dos documentos jurídicos obrigatório",
        message:
          "Para concluir a criação da sua conta, confirme abaixo o aceite dos Termos de Uso e da Política de Privacidade vigentes e solicite um novo link de acesso.",
        tone: "warning",
      };
    case "provisioning_failed":
      return {
        title: "Não foi possível concluir a preparação da sua conta",
        message:
          "Sua sessão foi encerrada por segurança porque o vínculo da organização não pôde ser confirmado no servidor. Solicite um novo link de acesso em instantes.",
        tone: "danger",
      };
    case "auth_failed":
      return {
        title: "Não foi possível validar o link de acesso",
        message:
          "Solicite um novo link de acesso informando seu e-mail abaixo.",
        tone: "danger",
      };
    default:
      return null;
  }
}

/**
 * Converte mensagens técnicas do Supabase Auth em orientações claras em pt-BR,
 * sem vazar detalhes internos do banco, tokens ou existência de outras contas.
 */
export function formatAuthError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";

  const message = raw.trim();
  if (!message) return FALLBACK;

  const lower = message.toLowerCase();

  if (
    lower.includes("invalid login credentials") ||
    lower.includes("invalid_credentials")
  ) {
    return "E-mail ou senha incorretos.";
  }

  if (lower.includes("email not confirmed")) {
    return "Confirme seu endereço de e-mail antes de entrar.";
  }

  if (
    lower.includes("otp_expired") ||
    lower.includes("token has expired") ||
    lower.includes("email link is invalid or has expired")
  ) {
    return "Este link de acesso expirou ou já foi utilizado. Solicite um novo e-mail.";
  }

  if (
    lower.includes("code verifier") ||
    lower.includes("pkce") ||
    lower.includes("flow_state_not_found") ||
    lower.includes("flow state")
  ) {
    return "Abra o link no mesmo navegador em que solicitou o acesso ou peça um novo link.";
  }

  if (
    lower.includes("too many requests") ||
    lower.includes("rate limit") ||
    lower.includes("over_email_send_rate_limit") ||
    lower.includes("for security purposes, you can only request this after")
  ) {
    return "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
  }

  if (
    lower.includes("invalid email") ||
    lower.includes("unable to validate email address")
  ) {
    return "Informe um endereço de e-mail válido.";
  }

  if (lower.includes("invalid_or_expired_invitation")) {
    return "Este convite é inválido, foi revogado ou expirou.";
  }

  if (lower.includes("user_already_in_organization")) {
    return "Esta conta já está vinculada a uma organização.";
  }

  if (lower.includes("network") || lower.includes("failed to fetch")) {
    return "Sem conexão com o servidor. Verifique sua internet e tente novamente.";
  }

  // Preserva mensagens curtas já escritas em português.
  if (/[ãõçáéíóúâêô]/i.test(message)) {
    return message;
  }

  return FALLBACK;
}

/**
 * Detecta erro do GoTrue quando `shouldCreateUser: false` encontra e-mail
 * ainda não registrado — usado no servidor para impedir enumeração de contas.
 */
export function isUserNotRegisteredOtpError(error: unknown): boolean {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
  const lower = raw.toLowerCase();
  return (
    lower.includes("signups not allowed for otp") ||
    lower.includes("user not found") ||
    lower.includes("otp_disabled")
  );
}
