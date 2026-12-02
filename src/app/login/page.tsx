"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import {
  CheckIcon,
  LoaderIcon,
  MessageSquareIcon,
  SparklesIcon,
  TagIcon,
  UnplugIcon,
} from "@/components/ui/icons";

const HIGHLIGHTS = [
  { icon: <MessageSquareIcon className="h-4 w-4" />, label: "Fila de atendimento com histórico completo" },
  { icon: <TagIcon className="h-4 w-4" />, label: "Etiquetas e respostas rápidas por organização" },
  { icon: <UnplugIcon className="h-4 w-4" />, label: "Uma sessão WhatsApp por número, isolada" },
];

export default function LoginPage() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase não configurado.");
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao entrar.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] bg-canvas">
      {/* Painel de marca (desktop) */}
      <aside className="relative hidden w-[46%] max-w-[38rem] flex-col justify-between overflow-hidden bg-sidebar px-10 py-12 text-sidebar-ink lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              "radial-gradient(rgb(var(--sidebar-line)) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
          aria-hidden
        />
        <div className="relative">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white">
              <MessageSquareIcon className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-semibold tracking-tight text-white">Customer</p>
              <p className="text-[11px] text-sidebar-muted">Conversations</p>
            </div>
          </div>

          <h1 className="mt-14 max-w-sm text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-white">
            A central de atendimento que organiza cada conversa.
          </h1>
          <p className="mt-3 max-w-sm text-[13px] leading-6 text-sidebar-muted">
            Quadro por prioridade, histórico paginado e conexões isoladas por número — sem perder o contexto
            de quem está do outro lado.
          </p>

          <ul className="mt-8 space-y-3">
            {HIGHLIGHTS.map((item) => (
              <li key={item.label} className="flex items-center gap-2.5 text-[12.5px] text-sidebar-ink/90">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-accent-ring">
                  {item.icon}
                </span>
                {item.label}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex items-center gap-2 text-[11px] text-sidebar-muted">
          <SparklesIcon className="h-3.5 w-3.5" />
          Dados protegidos por RLS por organização · hospedado no Railway
        </div>
      </aside>

      {/* Formulário */}
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="w-full max-w-[24rem]">
          <div className="mb-7 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white">
                <MessageSquareIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[13px] font-semibold tracking-tight text-ink">Customer</p>
                <p className="text-[11px] text-ink-subtle">Conversations</p>
              </div>
            </div>
          </div>

          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Entrar na conta</h2>
          <p className="mt-1 text-[13px] text-ink-subtle">
            Acesso administrativo ao atendimento ao cliente.
          </p>

          <div className="mt-6 rounded-panel border border-line bg-surface p-5 shadow-card sm:p-6">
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
                  />
                </Field>
                <Field label="Senha" htmlFor="login-password">
                  <TextInput
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="••••••••"
                  />
                </Field>

                {error && <Alert tone="danger">{error}</Alert>}

                <Button type="submit" className="w-full" disabled={loading}>
                  {loading && <LoaderIcon className="h-4 w-4 animate-spin" />}
                  {loading ? "Entrando…" : "Entrar"}
                </Button>
              </form>
            ) : (
              <div className="space-y-4">
                <Alert tone="warning" title="Modo de demonstração">
                  O Supabase ainda não está configurado. Você entrará com dados fictícios, sem gravar nada.
                </Alert>
                <Button className="w-full" onClick={() => router.push("/dashboard")}>
                  Entrar no modo de demonstração
                </Button>
              </div>
            )}
          </div>

          <p className="mt-5 flex items-start gap-2 text-[11.5px] leading-5 text-ink-faint">
            <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Sessões isoladas por organização. Nenhum número do WhatsApp é pareado automaticamente.
          </p>
        </div>
      </main>
    </div>
  );
}
