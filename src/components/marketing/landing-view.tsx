import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import {
  ArrowRightIcon,
  CheckCheckIcon,
  CheckIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PlayIcon,
  SendIcon,
  SmartphoneIcon,
  SparklesIcon,
  SplitIcon,
  TagIcon,
  UnplugIcon,
} from "@/components/ui/icons";
import { LivingHeadline } from "./living-headline";
import { PublicLegalFooter } from "@/components/legal/public-legal-footer";

interface LandingViewProps {
  demoMode: boolean;
}

const CAPABILITIES = [
  {
    icon: <LayoutGridIcon className="h-5 w-5" />,
    title: "Quadro por estado real",
    description:
      "Não lidas, Em aberto, Pendentes e Concluídas refletem o estado verdadeiro da conversa — sem etapas artificiais nem cartões perdidos.",
  },
  {
    icon: <SplitIcon className="h-5 w-5" />,
    title: "Dock de conversas e modo dividido",
    description:
      "Mantenha múltiplas conversas abertas numa faixa superior limpa ou compare até dois atendimentos lado a lado sem comprimir colunas.",
  },
  {
    icon: <UnplugIcon className="h-5 w-5" />,
    title: "Um número, uma sessão isolada",
    description:
      "Cada conta WhatsApp opera com sessão própria, histórico paginado, etiquetas da organização e respostas rápidas acionadas por /.",
  },
];

const SECURITY_POINTS = [
  "Isolamento estrito entre organizações via Row-Level Security (RLS) no banco de dados.",
  "Código de pareamento temporário visível somente a administradores autenticados e nunca gravado em log.",
  "Desconectar um aparelho preserva integralmente histórico de mensagens, conversas, notas e credenciais.",
];

export function LandingView({ demoMode }: LandingViewProps) {
  const primaryHref = demoMode ? "/dashboard" : "/login";
  const primaryLabel = demoMode ? "Abrir demonstração interativa" : "Entrar na central";

  return (
    <div className="min-h-[100dvh] bg-bg text-ink">
      {/* Barra superior limpa */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur-[6px]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 rounded-md py-1">
            <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-on-primary">
              <MessageSquareIcon className="h-4 w-4" />
            </span>
            <span className="font-display text-base font-semibold tracking-tight text-ink">
              Customer Conversations
            </span>
          </Link>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/login"
              className="inline-flex h-10 items-center justify-center rounded-md border border-line-strong bg-surface px-4 text-body font-semibold text-ink transition-colors duration-150 ease-emphasized hover:bg-surface-2"
            >
              Entrar
            </Link>
            {!demoMode && (
              <Link
                href="/cadastro"
                className="hidden h-10 items-center justify-center rounded-md bg-primary px-4 text-body font-semibold text-on-primary transition-colors duration-150 ease-emphasized hover:bg-primary-hover sm:inline-flex"
              >
                Criar conta
              </Link>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* 1. Hero com título variável vivo + mock fiel do produto */}
        <section className="relative overflow-hidden px-4 pb-16 pt-12 sm:px-6 md:pb-24 md:pt-16">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-80"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 65% 55% at 50% 0%, var(--primary-tint), transparent 72%)",
            }}
          />

          <div className="relative mx-auto max-w-6xl">
            <div className="max-w-3xl">
              <span className="inline-flex h-7 items-center gap-2 rounded-full border border-primary-border bg-primary-tint px-3 text-caption font-semibold text-primary">
                <SmartphoneIcon className="h-3.5 w-3.5" />
                Atendimento multi-conta para WhatsApp
              </span>

              <LivingHeadline
                text="Atendimento no WhatsApp sem perder o fio da conversa."
                className="mt-5"
              />

              <p className="mt-5 max-w-[56ch] text-lg leading-7 text-ink-2">
                Centralize múltiplos números em um quadro calmo, alterne entre atendimentos pelo
                dock de abas e responda com contexto completo do cliente.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href={primaryHref}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-primary px-5 text-body font-semibold text-on-primary shadow-e1 transition-colors duration-150 ease-emphasized hover:bg-primary-hover"
                >
                  {primaryLabel}
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
                {demoMode && (
                  <Link
                    href="/login"
                    className="inline-flex h-11 items-center justify-center rounded-md border border-line-strong bg-surface px-5 text-body font-semibold text-ink transition-colors duration-150 ease-emphasized hover:bg-surface-2"
                  >
                    Ver tela de acesso
                  </Link>
                )}
              </div>
            </div>

            {/* Mock vivo do produto construído com tokens e componentes reais */}
            <div
              aria-label="Prévia da interface do Customer Conversations"
              className="mt-12 overflow-hidden rounded-xl border border-line bg-surface shadow-e3"
            >
              <div className="flex min-h-[420px]">
                {/* Rail lateral congelado representado fielmente */}
                <div
                  aria-hidden="true"
                  className="hidden w-[60px] shrink-0 flex-col items-center gap-3 border-r border-[var(--rail-border)] bg-[var(--rail-bg)] py-4 sm:flex"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-control bg-[var(--rail-logo-bg)] text-[var(--rail-logo-fg)]">
                    <MessageSquareIcon className="h-4 w-4" />
                  </span>
                  <span className="h-px w-6 bg-[var(--rail-border)]" />
                  <span className="flex h-9 w-9 items-center justify-center rounded-control bg-[var(--rail-active-bg)] text-[var(--rail-on-active)]">
                    <LayoutGridIcon className="h-4 w-4" />
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center rounded-control text-[var(--rail-icon)]">
                    <UnplugIcon className="h-4 w-4" />
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center rounded-control text-[var(--rail-icon)]">
                    <TagIcon className="h-4 w-4" />
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center rounded-control text-[var(--rail-icon)]">
                    <SparklesIcon className="h-4 w-4" />
                  </span>
                </div>

                {/* Área principal do mock */}
                <div className="flex min-w-0 flex-1 flex-col bg-bg">
                  {/* Dock de conversas */}
                  <div className="flex h-12 items-center gap-1.5 overflow-x-auto border-b border-line bg-bg px-4">
                    <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-aux font-medium text-ink-2">
                      <LayoutGridIcon className="h-3.5 w-3.5" />
                      Quadro
                    </span>
                    <span className="mx-0.5 h-4 w-px shrink-0 bg-line" />
                    <span className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-line bg-surface pl-1.5 pr-3 text-aux font-semibold text-ink shadow-e1">
                      <Avatar name="Marina Costa" size="xs" />
                      Marina Costa
                    </span>
                    <span className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md pl-1.5 pr-2.5 text-aux font-medium text-ink-2">
                      <Avatar name="Carlos Eduardo" size="xs" />
                      Carlos Eduardo
                      <span className="count-badge">2</span>
                    </span>
                  </div>

                  {/* Cabeçalho clicável da conversa */}
                  <div className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name="Marina Costa" size="md" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-body font-semibold text-ink">Marina Costa</span>
                          <StatusPill tone="accent" label="Aberta" />
                          <span className="hidden h-6 items-center gap-1 rounded-full border border-ok-border bg-ok-tint px-2.5 text-caption font-medium text-ok sm:inline-flex">
                            <CheckIcon className="h-3 w-3" />
                            Orçamento aprovado
                          </span>
                        </div>
                        <p className="mt-0.5 truncate whitespace-nowrap text-caption tabular-nums text-ink-2">
                          +55 47 99124-8830 · Business · +55 47 99616-2721
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Mensagens e player de áudio */}
                  <div className="flex-1 space-y-2.5 p-4 sm:px-8">
                    <div className="flex justify-center">
                      <span className="inline-flex h-6 items-center rounded-full border border-line bg-surface px-3 text-caption font-medium text-ink-2">
                        Hoje
                      </span>
                    </div>

                    <div className="flex justify-start">
                      <div className="max-w-md rounded-bubble rounded-tl-tail border border-line bg-bubble-in px-3 py-2 text-bubble text-ink">
                        Bom dia! Conseguem confirmar o prazo de entrega para Itajaí?
                        <span className="ml-3 text-[11px] tabular-nums text-ink-3">09:41</span>
                      </div>
                    </div>

                    <div className="flex justify-start">
                      <div className="w-64 rounded-bubble border border-line bg-bubble-in px-3 py-2 text-ink">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                            <PlayIcon className="h-3.5 w-3.5" />
                          </span>
                          <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-line">
                            <span className="block h-full w-2/5 rounded-full bg-primary" />
                          </div>
                          <span className="text-caption tabular-nums text-ink-3">0:18</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-ink-3">
                          <span>Áudio · 61,5 KB</span>
                          <span>09:42</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <div className="max-w-md rounded-bubble rounded-tr-tail bg-bubble-out px-3 py-2 text-bubble text-bubble-out-ink">
                        Olá, Marina! Confirmado para quinta-feira pela manhã. Já registrei a
                        observação na sua ficha.
                        <span className="ml-3 inline-flex items-center gap-1 text-[11px] tabular-nums text-bubble-out-meta">
                          09:44
                          <CheckCheckIcon className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Compositor arredondado xl (mock alinhado ao PR #89:
                      sem botão dedicado de "/" e placeholder curto) */}
                  <div className="px-4 pb-4 sm:px-8">
                    <div className="flex h-12 items-center gap-2.5 rounded-xl border border-line-strong bg-surface px-3">
                      <span className="flex-1 truncate text-body text-ink-3">
                        Sua mensagem...
                      </span>
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-on-primary">
                        <SendIcon className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Três capacidades reais */}
        <section className="border-t border-line bg-surface py-16 md:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">
                Feito para operações reais de atendimento
              </h2>
              <p className="mt-2 text-body leading-6 text-ink-2">
                Cada recurso responde diretamente à rotina de quem acompanha conversas, números e
                histórico ao longo do dia.
              </p>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {CAPABILITIES.map((item) => (
                <article
                  key={item.title}
                  className="rounded-lg border border-line bg-bg p-6"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-control bg-primary-tint text-primary">
                    {item.icon}
                  </span>
                  <h3 className="mt-4 font-display text-lg font-semibold tracking-tight text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-body leading-6 text-ink-2">{item.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Segurança e isolamento */}
        <section className="border-t border-line bg-bg py-16">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 md:grid-cols-[1fr_1.2fr] md:items-center">
            <div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-ink">
                Isolamento por organização e controle explícito de sessão
              </h2>
              <p className="mt-2 text-body leading-6 text-ink-2">
                Nenhuma conta é pareada automaticamente e nenhuma ação cotidiana remove histórico
                ou credenciais por acidente.
              </p>
            </div>

            <ul className="space-y-3 rounded-lg border border-line bg-surface p-6">
              {SECURITY_POINTS.map((point) => (
                <li key={point} className="flex items-start gap-3 text-body leading-6 text-ink">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ok-tint text-ok">
                    <CheckIcon className="h-3.5 w-3.5" />
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 4. CTA final */}
        <section className="border-t border-line bg-surface py-14">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 sm:px-6 md:flex-row md:items-center">
            <div>
              <h2 className="font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                Pronto para organizar o atendimento da equipe?
              </h2>
              <p className="mt-1 text-body text-ink-2">
                Acesse sua organização ou explore o ambiente de demonstração.
              </p>
            </div>
            <Link
              href={primaryHref}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-primary px-5 text-body font-semibold text-on-primary transition-colors duration-150 ease-emphasized hover:bg-primary-hover"
            >
              {primaryLabel}
              <ArrowRightIcon className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <PublicLegalFooter />
    </div>
  );
}
