"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { formatAuthError } from "@/lib/auth/auth-error";
import { safeRedirectPath } from "@/lib/auth/safe-redirect";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  SparklesIcon,
  UnplugIcon,
} from "@/components/ui/icons";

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
    label: "Respostas rápidas com / sem envio acidental",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase não configurado.");
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      const nextParam =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("next")
          : null;
      const destination =
        typeof window !== "undefined"
          ? safeRedirectPath(nextParam, window.location.origin)
          : "/dashboard";
      router.push(destination);
      router.refresh();
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-[100dvh] bg-bg lg:grid-cols-[minmax(0,52%)_minmax(0,48%)]">
      {/* Coluna esquerda (52%, desktop >= 1024px): superfície calma + malha orgânica sutil */}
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

          {/* Copia de marketing — não é o h1 da página (que fica no cartão de
              login, visível também no mobile, onde esta coluna é escondida). */}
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
          Protegido por RLS por organização.
        </p>
      </aside>

      {/* Coluna direita (48%): ThemeToggle no topo direito + cartão centralizado de 400px */}
      <main className="relative flex flex-col items-center justify-center px-5 py-16 sm:px-8">
        <div className="absolute right-5 top-5 flex items-center gap-2">
          {!configured && (
            <Link
              href="/bem-vindo"
              className="rounded-md px-3 py-2 text-aux font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            >
              Visão geral
            </Link>
          )}
          <ThemeToggle />
        </div>

        <div className="w-full max-w-[400px]">
          <div className="mb-7 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-on-primary">
                <MessageSquareIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="font-display text-body font-semibold tracking-tight text-ink">
                  Customer Conversations
                </p>
                <p className="text-caption text-ink-3">Atendimento via WhatsApp</p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-6 shadow-e1 sm:p-8">
            <h1 className="font-display text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-ink">
              Entrar na conta
            </h1>
            <p className="mt-1.5 text-body text-ink-2">
              Acesso da equipe ao painel de conversas.
            </p>

            <div className="mt-6">
              {configured ? (
                <form onSubmit={handleSignIn} className="space-y-4">
                  <Field label="E-mail" htmlFor="login-email">
                    <TextInput
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="voce@empresa.com"
                      className="h-11"
                    />
                  </Field>

                  <Field label="Senha" htmlFor="login-password">
                    <div className="relative">
                      <TextInput
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Sua senha"
                        className="h-11 pr-11"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                        title={showPassword ? "Ocultar senha" : "Mostrar senha"}
                        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-control text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
                      >
                        {showPassword ? (
                          <EyeOffIcon className="h-4 w-4" />
                        ) : (
                          <EyeIcon className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </Field>

                  {error && <Alert tone="danger">{error}</Alert>}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={loading}
                    disabled={loading}
                    className="w-full"
                  >
                    {loading ? "Entrando…" : "Entrar"}
                  </Button>
                </form>
              ) : (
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
              )}
            </div>
          </div>

          <p className="mt-5 flex items-start gap-2 px-1 text-caption leading-5 text-ink-3">
            <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            Sessões isoladas por organização. Nenhum número do WhatsApp é pareado automaticamente.
          </p>
        </div>
      </main>
    </div>
  );
}
