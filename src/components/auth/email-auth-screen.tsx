"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { describeCallbackErrorCode } from "@/lib/auth/auth-error";
import {
  normalizeAndValidateEmail,
  normalizeInviteToken,
} from "@/lib/auth/email-validation";
import { safeRedirectPath } from "@/lib/auth/safe-redirect";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import {
  CheckIcon,
  LayoutGridIcon,
  MailIcon,
  MessageSquareIcon,
  SparklesIcon,
  UnplugIcon,
} from "@/components/ui/icons";
import { PublicLegalFooter } from "@/components/legal/public-legal-footer";
import { cn } from "@/lib/utils";

const HIGHLIGHTS = [
  {
    icon: <UnplugIcon className="h-4 w-4" />,
    label: "Um número, uma sessão isolada",
  },
  {
    icon: <LayoutGridIcon className="h-4 w-4" />,
    label: "Quadro por estado real da conversa",
  },
  {
    icon: <SparklesIcon className="h-4 w-4" />,
    label: "Acesso seguro por link mágico, sem senhas",
  },
];

export interface EmailAuthScreenProps {
  mode: "login" | "signup";
  initialAuthError?: string | null;
  initialNext?: string | null;
  initialInviteToken?: string | null;
}

export function EmailAuthScreen({
  mode,
  initialAuthError = null,
  initialNext = null,
  initialInviteToken = null,
}: EmailAuthScreenProps) {
  const router = useRouter();
  const configured = isSupabaseConfigured();

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [acceptedLegal, setAcceptedLegal] = useState(false);

  const [loading, setLoading] = useState(false);
  const requestInFlightRef = useRef(false);
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [authErrorCode, setAuthErrorCode] = useState<string | null>(initialAuthError);
  const [nextParam, setNextParam] = useState<string | null>(initialNext);
  const [inviteToken, setInviteToken] = useState<string | null>(() =>
    normalizeInviteToken(initialInviteToken),
  );

  // Sincroniza parâmetros da URL no cliente sem exigir useSearchParams().
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const err = params.get("auth_error");
    const next = params.get("next");
    const invite = params.get("convite") ?? params.get("invite");
    if (err) setAuthErrorCode(err);
    if (next) setNextParam(safeRedirectPath(next, window.location.origin));
    if (invite) setInviteToken(normalizeInviteToken(invite));
  }, []);

  // Contagem regressiva do intervalo mínimo para reenviar o link mágico.
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const callbackBanner = useMemo(
    () => describeCallbackErrorCode(authErrorCode),
    [authErrorCode],
  );

  const switchHref = useMemo(() => {
    const base = mode === "login" ? "/cadastro" : "/login";
    const params = new URLSearchParams();
    if (nextParam && nextParam !== "/dashboard") params.set("next", nextParam);
    if (inviteToken) params.set("convite", inviteToken);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }, [mode, nextParam, inviteToken]);

  async function requestMagicLink(targetEmail: string) {
    if (requestInFlightRef.current) return;
    setError(null);

    const validated = normalizeAndValidateEmail(targetEmail);
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    if (mode === "signup" && !acceptedLegal) {
      setError(
        "Confirme o aceite dos Termos de Uso e a ciência da Política de Privacidade para criar sua conta.",
      );
      return;
    }

    requestInFlightRef.current = true;
    setLoading(true);
    try {
      const response = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: validated.email,
          intent: mode,
          ...(mode === "signup"
            ? {
                fullName,
                organizationName: inviteToken ? undefined : organizationName,
                acceptedTerms: acceptedLegal,
                acceptedPrivacy: acceptedLegal,
              }
            : {}),
          ...(inviteToken ? { inviteToken } : {}),
          ...(nextParam ? { next: nextParam } : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
      };

      if (!response.ok) {
        if (typeof payload.retryAfterSeconds === "number" && payload.retryAfterSeconds > 0) {
          setCooldownSeconds(payload.retryAfterSeconds);
        }
        setError(
          payload.error ?? "Não foi possível enviar o link de acesso. Tente novamente.",
        );
        return;
      }

      setAuthErrorCode(null);
      setSentToEmail(validated.email);
      setCooldownSeconds(
        typeof payload.cooldownSeconds === "number" && payload.cooldownSeconds > 0
          ? payload.cooldownSeconds
          : 60,
      );
    } catch {
      setError(
        "Falha de conexão com o servidor. Verifique sua internet e tente novamente.",
      );
    } finally {
      requestInFlightRef.current = false;
      setLoading(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    await requestMagicLink(email);
  }

  async function handleResend() {
    if (!sentToEmail || loading || cooldownSeconds > 0) return;
    await requestMagicLink(sentToEmail);
  }

  const isSignup = mode === "signup";
  const emailInputId = isSignup ? "signup-email" : "login-email";

  return (
    <div className="grid min-h-[100dvh] bg-bg lg:grid-cols-[minmax(0,52%)_minmax(0,48%)]">
      {/* Coluna esquerda institucional (desktop >= 1024px) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-surface-2 px-12 py-12 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(circle at 18% 16%, var(--primary-tint), transparent 52%), radial-gradient(circle at 86% 84%, var(--ok-tint), transparent 48%)",
          }}
        />

        <div className="relative">
          <Link href="/bem-vindo" className="inline-flex items-center gap-3 rounded-md py-1">
            <span className="flex h-10 w-10 items-center justify-center rounded-control bg-primary text-on-primary">
              <MessageSquareIcon className="h-5 w-5" />
            </span>
            <div>
              <p className="font-display text-base font-semibold tracking-tight text-ink">
                Customer Conversations
              </p>
              <p className="text-caption text-ink-3">Atendimento via WhatsApp</p>
            </div>
          </Link>

          {/* Cópia institucional em <p>: preserva um único <h1> visível em todos os breakpoints */}
          <p className="mt-16 max-w-lg font-display text-[36px] font-semibold leading-[42px] tracking-[-0.022em] text-ink">
            Todas as conversas do seu WhatsApp em um só lugar, com contexto real.
          </p>
          <p className="mt-4 max-w-md text-body leading-6 text-ink-2">
            Quadro por prioridade, dock de conversas abertas e conexões independentes por número —
            sem perder o histórico de quem está do outro lado.
          </p>

          <ul className="mt-10 space-y-3.5">
            {HIGHLIGHTS.map((item) => (
              <li
                key={item.label}
                className="flex items-center gap-3 text-body font-medium text-ink"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-primary-border bg-primary-tint text-primary">
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative flex items-center gap-2 text-aux text-ink-3">
          <CheckIcon className="h-4 w-4 text-primary" />
          Isolamento multi-tenant protegido por RLS por organização.
        </p>
      </aside>

      {/* Coluna principal com cartão de acesso e rodapé jurídico discreto */}
      <main className="relative flex min-h-[100dvh] flex-col justify-between px-5 pb-6 pt-16 sm:px-8">
        <div className="absolute right-5 top-5 flex items-center gap-2">
          <Link
            href="/bem-vindo"
            className="rounded-md px-3 py-2 text-aux font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
          >
            Visão geral
          </Link>
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-6">
          <div className="mb-6 lg:hidden">
            <Link href="/bem-vindo" className="inline-flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-on-primary">
                <MessageSquareIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="font-display text-body font-semibold tracking-tight text-ink">
                  Customer Conversations
                </p>
                <p className="text-caption text-ink-3">Atendimento via WhatsApp</p>
              </div>
            </Link>
          </div>

          <div className="rounded-xl border border-line bg-surface p-6 shadow-e1 sm:p-8">
            {configured && (
              <nav
                aria-label="Alternar entre entrar e criar conta"
                className="mb-6 grid grid-cols-2 rounded-lg border border-line bg-surface-2 p-1"
              >
                <Link
                  href={isSignup ? switchHref : "/login"}
                  aria-current={!isSignup ? "page" : undefined}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-md text-aux font-semibold transition-colors",
                    !isSignup
                      ? "bg-surface text-ink shadow-e1"
                      : "text-ink-2 hover:text-ink",
                  )}
                >
                  Entrar
                </Link>
                <Link
                  href={!isSignup ? switchHref : "/cadastro"}
                  aria-current={isSignup ? "page" : undefined}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-md text-aux font-semibold transition-colors",
                    isSignup
                      ? "bg-surface text-ink shadow-e1"
                      : "text-ink-2 hover:text-ink",
                  )}
                >
                  Criar conta
                </Link>
              </nav>
            )}

            <h1 className="font-display text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-ink">
              {isSignup ? "Criar conta" : "Entrar na conta"}
            </h1>
            <p className="mt-1.5 text-body text-ink-2">
              {isSignup
                ? inviteToken
                  ? "Confirme o endereço convidado para ingressar na organização."
                  : "Cadastre seu endereço de acesso. Sua organização é ativada somente após confirmar o link enviado."
                : "Acesso exclusivo por link mágico enviado para sua caixa de entrada."}
            </p>

            {callbackBanner && !sentToEmail && (
              <Alert
                tone={callbackBanner.tone}
                title={callbackBanner.title}
                className="mt-5"
              >
                {callbackBanner.message}
              </Alert>
            )}

            <div className="mt-6">
              {!configured ? (
                <div className="space-y-4">
                  <Alert tone="warning" title="Modo de demonstração">
                    O Supabase ainda não está configurado. Você entrará com dados fictícios, sem
                    gravar nada.
                  </Alert>
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full"
                    onClick={() => router.push("/dashboard")}
                  >
                    Entrar no modo de demonstração
                  </Button>
                </div>
              ) : sentToEmail ? (
                <div className="space-y-4" role="status" aria-live="polite">
                  <div className="rounded-lg border border-primary-border bg-primary-tint/70 p-4">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-primary">
                        <MailIcon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-body font-semibold text-ink">
                          Verifique sua caixa de entrada
                        </p>
                        <p className="mt-1 text-aux leading-5 text-ink-2">
                          {isSignup ? (
                            <>
                              Se <span className="font-semibold text-ink">{sentToEmail}</span>{" "}
                              puder receber mensagens, enviamos um link de uso único para confirmar
                              o acesso e concluir o ambiente.
                            </>
                          ) : (
                            <>
                              Se <span className="font-semibold text-ink">{sentToEmail}</span>{" "}
                              possuir acesso ativo no Customer Conversations, você receberá o link
                              mágico em instantes. Caso seja seu primeiro acesso, use{" "}
                              <Link
                                href={switchHref}
                                className="font-semibold text-primary underline underline-offset-4"
                              >
                                Criar conta
                              </Link>
                              .
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="text-caption leading-5 text-ink-3">
                    Abra o link neste mesmo navegador para concluir a validação de segurança (PKCE).
                    Verifique também a pasta de spam ou promoções.
                  </p>

                  {error && <Alert tone="danger">{error}</Alert>}

                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      loading={loading}
                      disabled={loading || cooldownSeconds > 0}
                      onClick={() => void handleResend()}
                      className="flex-1"
                    >
                      {cooldownSeconds > 0
                        ? `Reenviar em ${cooldownSeconds}s`
                        : "Reenviar link de acesso"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      disabled={loading}
                      onClick={() => {
                        setSentToEmail(null);
                        setError(null);
                      }}
                    >
                      Alterar endereço
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                  <Field
                    label="E-mail"
                    htmlFor={emailInputId}
                    hint="Não pedimos senha. Enviaremos um link temporário de uso único."
                  >
                    <TextInput
                      id={emailInputId}
                      type="email"
                      inputMode="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="voce@empresa.com.br"
                      className="h-11"
                    />
                  </Field>

                  {isSignup && (
                    <div className="space-y-3 rounded-lg border border-line bg-bg/70 p-3.5">
                      <p className="text-caption font-medium text-ink-2">
                        Dados iniciais do ambiente (opcional — não são credenciais)
                      </p>

                      {!inviteToken && (
                        <Field label="Nome da organização" htmlFor="signup-org-name">
                          <TextInput
                            id="signup-org-name"
                            type="text"
                            autoComplete="organization"
                            maxLength={120}
                            value={organizationName}
                            onChange={(event) => setOrganizationName(event.target.value)}
                            placeholder="Ex.: Atendimento Comercial Ltda"
                            className="h-10"
                          />
                        </Field>
                      )}

                      <Field label="Seu nome de exibição" htmlFor="signup-full-name">
                        <TextInput
                          id="signup-full-name"
                          type="text"
                          autoComplete="name"
                          maxLength={120}
                          value={fullName}
                          onChange={(event) => setFullName(event.target.value)}
                          placeholder="Ex.: Maria Oliveira"
                          className="h-10"
                        />
                      </Field>
                    </div>
                  )}

                  {isSignup && (
                    <label
                      htmlFor="signup-legal-consent"
                      className="flex cursor-pointer items-start gap-3 rounded-lg border-2 border-primary-border bg-primary-tint/30 p-4 text-body font-medium leading-6 text-ink shadow-sm transition-colors hover:border-primary"
                    >
                      <input
                        id="signup-legal-consent"
                        type="checkbox"
                        checked={acceptedLegal}
                        onChange={(event) => {
                          setAcceptedLegal(event.target.checked);
                          if (error) setError(null);
                        }}
                        className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer appearance-auto rounded border-2 border-ink-3 bg-surface accent-blue-600 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30"
                      />
                      <span>
                        Li e aceito os{" "}
                        <Link
                          href="/termos"
                          className="font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                        >
                          Termos de Uso
                        </Link>{" "}
                        e declaro ciência da{" "}
                        <Link
                          href="/privacidade"
                          className="font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                        >
                          Política de Privacidade
                        </Link>
                        .
                      </span>
                    </label>
                  )}

                  {error && <Alert tone="danger">{error}</Alert>}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={loading}
                    disabled={loading}
                    className="w-full"
                  >
                    {loading
                      ? "Enviando link…"
                      : isSignup
                        ? "Criar conta por e-mail"
                        : "Enviar link de acesso"}
                  </Button>

                  <p className="pt-1 text-center text-aux text-ink-2">
                    {isSignup ? (
                      <>
                        Já possui uma conta?{" "}
                        <Link
                          href={switchHref}
                          className="font-semibold text-primary underline-offset-4 hover:underline"
                        >
                          Entrar na conta
                        </Link>
                      </>
                    ) : (
                      <>
                        Primeiro acesso da equipe?{" "}
                        <Link
                          href={switchHref}
                          className="font-semibold text-primary underline-offset-4 hover:underline"
                        >
                          Criar conta
                        </Link>
                      </>
                    )}
                  </p>
                </form>
              )}
            </div>
          </div>

          <p className="mt-4 flex items-start gap-2 px-1 text-caption leading-5 text-ink-3">
            <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            Sessões isoladas por organização. Nenhum número do WhatsApp é pareado automaticamente.
          </p>
        </div>

        <PublicLegalFooter compact className="mt-6" />
      </main>
    </div>
  );
}
