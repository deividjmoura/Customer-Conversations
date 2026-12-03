import { describe, expect, it } from "vitest";
import { formatAuthError } from "./auth-error";

describe("formatAuthError", () => {
  it("traduz credenciais inválidas do Supabase para pt-BR", () => {
    expect(formatAuthError(new Error("Invalid login credentials"))).toBe(
      "E-mail ou senha incorretos.",
    );
  });

  it("traduz e-mail não confirmado e limite de tentativas para pt-BR", () => {
    expect(formatAuthError({ message: "Email not confirmed" })).toBe(
      "Confirme seu endereço de e-mail antes de entrar.",
    );
    expect(formatAuthError(new Error("Request rate limit reached"))).toBe(
      "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.",
    );
  });

  it("preserva mensagens já localizadas e usa fallback limpo para erro vazio", () => {
    expect(formatAuthError(new Error("Supabase não configurado."))).toBe(
      "Supabase não configurado.",
    );
    expect(formatAuthError(null)).toBe("Não foi possível entrar. Tente novamente.");
  });
});
