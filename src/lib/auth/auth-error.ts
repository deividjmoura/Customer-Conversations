/**
 * Converte mensagens técnicas do Supabase Auth em mensagens claras em pt-BR.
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
    normalized.includes("invalid login credentials") ||
    normalized.includes("invalid_credentials") ||
    normalized.includes("invalid email or password")
  ) {
    return "E-mail ou senha incorretos.";
  }

  if (normalized.includes("email not confirmed")) {
    return "Confirme seu endereço de e-mail antes de entrar.";
  }

  if (
    normalized.includes("too many requests") ||
    normalized.includes("rate limit") ||
    normalized.includes("over_request_rate_limit")
  ) {
    return "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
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
