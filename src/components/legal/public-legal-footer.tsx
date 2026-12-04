import Link from "next/link";
import { LEGAL_PUBLIC_ROUTES, SUPPLIER_IDENTITY } from "@/lib/legal/supplier";
import { cn } from "@/lib/utils";

interface PublicLegalFooterProps {
  className?: string;
  compact?: boolean;
}

/**
 * Rodapé institucional discreto, responsivo e acessível exibido nas telas de
 * cadastro, login, apresentação e páginas jurídicas públicas.
 *
 * - Usa exclusivamente rotas públicas estáveis (nunca arquivos .md brutos).
 * - Preserva alvos de toque confortáveis no mobile e contraste adequado.
 */
export function PublicLegalFooter({ className, compact = false }: PublicLegalFooterProps) {
  return (
    <footer
      className={cn(
        "w-full border-t border-line text-caption text-ink-2",
        compact ? "pt-4" : "bg-bg py-6",
        className,
      )}
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-3",
          compact ? "max-w-[440px]" : "max-w-6xl px-4 sm:px-6",
        )}
      >
        <nav
          aria-label="Documentos legais e institucionais"
          className="flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          {LEGAL_PUBLIC_ROUTES.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-[32px] items-center rounded-sm py-1 font-medium text-ink-2 underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring"
            >
              {compact ? item.shortLabel : item.label}
            </Link>
          ))}
        </nav>

        <div className="space-y-1 text-[11.5px] leading-[17px] text-ink-3">
          <p>
            <span className="font-medium text-ink-2">{SUPPLIER_IDENTITY.productName}</span>
            {" · "}
            <span>{SUPPLIER_IDENTITY.legalName}</span>
            {" · "}
            <span className="tabular-nums">CNPJ {SUPPLIER_IDENTITY.cnpj}</span>
            {" · "}
            <span>MEI</span>
          </p>
          <p>
            Contato e privacidade (LGPD):{" "}
            <a
              href={`mailto:${SUPPLIER_IDENTITY.contactEmail}`}
              className="font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring"
            >
              {SUPPLIER_IDENTITY.contactEmail}
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
