import type { Metadata } from "next";
import Link from "next/link";
import { SUPPLIER_IDENTITY } from "@/lib/legal/supplier";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { MessageSquareIcon } from "@/components/ui/icons";
import { PublicLegalFooter } from "@/components/legal/public-legal-footer";

export const metadata: Metadata = {
  title: "Contato, Suporte e Privacidade (LGPD)",
  description:
    "Identificação oficial do fornecedor, canal institucional de contato e procedimento para solicitações de titulares (LGPD).",
};

export default function ContatoPage() {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-bg text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur-[6px]">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/bem-vindo" className="inline-flex items-center gap-2.5 rounded-md py-1">
            <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-on-primary">
              <MessageSquareIcon className="h-4 w-4" />
            </span>
            <div>
              <span className="block font-display text-sm font-semibold tracking-tight text-ink sm:text-base">
                Customer Conversations
              </span>
              <span className="block text-[11px] leading-4 text-ink-3">
                Canal institucional e privacidade
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/login"
              className="inline-flex h-9 items-center justify-center rounded-md border border-line-strong bg-surface px-3.5 text-aux font-semibold text-ink transition-colors hover:bg-surface-2"
            >
              Entrar
            </Link>
            <Link
              href="/cadastro"
              className="hidden h-9 items-center justify-center rounded-md bg-primary px-3.5 text-aux font-semibold text-on-primary transition-colors hover:bg-primary-hover sm:inline-flex"
            >
              Criar conta
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-e1 sm:p-10">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[32px] sm:leading-[38px]">
            Contato, Suporte e Direitos de Privacidade (LGPD)
          </h1>
          <p className="mt-2 max-w-3xl text-body leading-6 text-ink-2">
            Canal oficial para dúvidas institucionais, suporte administrativo da conta, reporte de
            abuso ou vulnerabilidades e exercício de direitos previstos na Lei Geral de Proteção de
            Dados Pessoais (Lei nº 13.709/2018).
          </p>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <section className="rounded-lg border border-line bg-bg p-5">
              <h2 className="font-display text-lg font-semibold text-ink">
                Identificação oficial do fornecedor
              </h2>
              <dl className="mt-4 space-y-2.5 text-aux leading-5">
                <div>
                  <dt className="text-ink-3">Produto</dt>
                  <dd className="font-medium text-ink">{SUPPLIER_IDENTITY.productName}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">Nome empresarial</dt>
                  <dd className="font-medium text-ink">{SUPPLIER_IDENTITY.legalName}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">Titular</dt>
                  <dd className="font-medium text-ink">{SUPPLIER_IDENTITY.ownerName}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">CNPJ e enquadramento</dt>
                  <dd className="font-medium tabular-nums text-ink">
                    {SUPPLIER_IDENTITY.cnpj} · {SUPPLIER_IDENTITY.legalForm} (Situação:{" "}
                    {SUPPLIER_IDENTITY.registrationStatus})
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-3">E-mail profissional e canal de privacidade</dt>
                  <dd className="mt-0.5">
                    <a
                      href={`mailto:${SUPPLIER_IDENTITY.contactEmail}`}
                      className="font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                    >
                      {SUPPLIER_IDENTITY.contactEmail}
                    </a>
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-lg border border-line bg-bg p-5">
              <h2 className="font-display text-lg font-semibold text-ink">
                Como enviar solicitações LGPD ou de segurança
              </h2>
              <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-aux leading-5 text-ink-2">
                <li>
                  Escreva para{" "}
                  <a
                    href={`mailto:${SUPPLIER_IDENTITY.contactEmail}?subject=Solicita%C3%A7%C3%A3o%20LGPD%20%E2%80%94%20Customer%20Conversations`}
                    className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
                  >
                    {SUPPLIER_IDENTITY.contactEmail}
                  </a>{" "}
                  indicando no assunto se se trata de <strong>Privacidade / LGPD</strong>,{" "}
                  <strong>Suporte de Conta</strong> ou <strong>Segurança / Abuso</strong>.
                </li>
                <li>
                  Informe seu nome, o e-mail ou telefone relacionado e a descrição objetiva da
                  solicitação (sem jamais incluir links mágicos de acesso nem códigos de verificação).
                </li>
                <li>
                  Quando o pedido envolver conversas e atendimentos conduzidos por uma{" "}
                  <strong>Empresa Cliente</strong> que utiliza a Plataforma, a empresa cliente atua
                  como <strong>Controladora</strong> daqueles dados; o fornecedor encaminhará a
                  demanda ao administrador responsável e prestará o apoio técnico aplicável.
                </li>
              </ol>
            </section>
          </div>

          <section className="mt-8 border-t border-line pt-6">
            <h2 className="font-display text-base font-semibold text-ink">
              Documentos relacionados
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/privacidade"
                className="rounded-md border border-line bg-bg px-3.5 py-2 text-aux font-medium text-ink transition-colors hover:bg-surface-2"
              >
                Política de Privacidade
              </Link>
              <Link
                href="/termos"
                className="rounded-md border border-line bg-bg px-3.5 py-2 text-aux font-medium text-ink transition-colors hover:bg-surface-2"
              >
                Termos de Uso
              </Link>
              <Link
                href="/dpa"
                className="rounded-md border border-line bg-bg px-3.5 py-2 text-aux font-medium text-ink transition-colors hover:bg-surface-2"
              >
                Acordo de Tratamento de Dados (DPA)
              </Link>
              <Link
                href="/consentimento-whatsapp"
                className="rounded-md border border-line bg-bg px-3.5 py-2 text-aux font-medium text-ink transition-colors hover:bg-surface-2"
              >
                Conexão WhatsApp
              </Link>
              <Link
                href="/seguranca"
                className="rounded-md border border-line bg-bg px-3.5 py-2 text-aux font-medium text-ink transition-colors hover:bg-surface-2"
              >
                Política de Segurança
              </Link>
            </div>
          </section>
        </div>
      </main>

      <PublicLegalFooter />
    </div>
  );
}
