import { describe, expect, it } from "vitest";
import {
  describeCallbackErrorCode,
  formatAuthError,
  isUserNotRegisteredOtpError,
} from "./auth-error";

describe("formatAuthError", () => {
  it("traduz credenciais inválidas do Supabase para pt-BR", () => {
    expect(formatAuthError(new Error("Invalid login credentials"))).toBe(
      "E-mail ou senha incorretos.",
    );
  });

  it("traduz e-mail não confirmado, link expirado, PKCE e limite de tentativas para pt-BR", () => {
    expect(formatAuthError({ message: "Email not confirmed" })).toBe(
      "Confirme seu endereço de e-mail antes de entrar.",
    );
    expect(formatAuthError(new Error("Email link is invalid or has expired"))).toContain(
      "expirou ou já foi utilizado",
    );
    expect(formatAuthError(new Error("both auth code and code verifier should be non-empty"))).toContain(
      "mesmo navegador",
    );
    expect(formatAuthError(new Error("Request rate limit reached"))).toBe(
      "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.",
    );
  });

  it("traduz erros de convite e vínculo de organização existente", () => {
    expect(formatAuthError(new Error("invalid_or_expired_invitation"))).toContain(
      "convite é inválido",
    );
    expect(formatAuthError(new Error("user_already_in_organization"))).toContain(
      "já está vinculada a uma organização",
    );
  });

  it("identifica erro interno do GoTrue para conta inexistente no OTP sem expor ao cliente", () => {
    expect(isUserNotRegisteredOtpError(new Error("Signups not allowed for otp"))).toBe(true);
    expect(isUserNotRegisteredOtpError(new Error("User not found"))).toBe(true);
    expect(isUserNotRegisteredOtpError(new Error("over_email_send_rate_limit"))).toBe(false);
  });

  it("descreve códigos de erro do callback de autenticação", () => {
    expect(describeCallbackErrorCode("link_expired")?.title).toContain("expirado");
    expect(describeCallbackErrorCode("same_browser_required")?.title).toContain(
      "mesmo navegador",
    );
    expect(describeCallbackErrorCode("invalid_invitation")?.tone).toBe("danger");
    expect(describeCallbackErrorCode("already_in_organization")?.tone).toBe("danger");
    expect(describeCallbackErrorCode("legal_consent_required")?.tone).toBe("warning");
    expect(describeCallbackErrorCode("legal_consent_required")?.message).toContain(
      "Termos de Uso",
    );
    expect(describeCallbackErrorCode("provisioning_failed")?.tone).toBe("danger");
    expect(describeCallbackErrorCode("unknown_code")).toBeNull();
  });

  it("preserva mensagens já localizadas e usa fallback limpo para erro vazio", () => {
    expect(formatAuthError(new Error("Supabase não configurado."))).toBe(
      "Supabase não configurado.",
    );
    expect(formatAuthError(null)).toBe("Não foi possível entrar. Tente novamente.");
  });
});
