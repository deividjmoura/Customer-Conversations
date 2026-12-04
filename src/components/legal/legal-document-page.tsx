import React from "react";
import Link from "next/link";
import {
  LEGAL_DOCUMENTS,
  loadLegalDocumentMarkdown,
  resolveLegalHref,
  type LegalDocumentSlug,
} from "@/lib/legal/documents";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { MessageSquareIcon } from "@/components/ui/icons";
import { PublicLegalFooter } from "./public-legal-footer";

const ORDERED_NAV_SLUGS: LegalDocumentSlug[] = [
  "privacy",
  "terms",
  "acceptable-use",
  "security",
  "dpa",
  "retention",
  "whatsapp-consent",
  "incident-response",
];

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex =
    /(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)|(\[([^\]]+)\]\(([^)]+)\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1] !== undefined) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-ink">
          {renderInline(match[2])}
        </strong>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(
        <em key={`i-${key++}`} className="italic">
          {renderInline(match[4])}
        </em>,
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <code
          key={`c-${key++}`}
          className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[12.5px] text-ink"
        >
          {match[6]}
        </code>,
      );
    } else if (match[7] !== undefined) {
      const href = resolveLegalHref(match[9]);
      const label = match[8];
      if (href.startsWith("/")) {
        nodes.push(
          <Link
            key={`l-${key++}`}
            href={href}
            className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
          >
            {label}
          </Link>,
        );
      } else {
        nodes.push(
          <a
            key={`a-${key++}`}
            href={href}
            target={href.startsWith("http") ? "_blank" : undefined}
            rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
            className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
          >
            {label}
          </a>,
        );
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderMarkdownBlocks(markdown: string): React.ReactNode[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Linha horizontal
    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${blockKey++}`} className="my-8 border-line" />);
      i += 1;
      continue;
    }

    // Títulos (# h1 principal do arquivo é omitido pois o cabeçalho da página já renderiza o h1 único)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].trim();
      if (level === 1) {
        i += 1;
        continue;
      }
      if (level === 2) {
        blocks.push(
          <h2
            key={`h2-${blockKey++}`}
            className="mt-9 scroll-mt-24 font-display text-xl font-semibold tracking-tight text-ink sm:text-[22px]"
          >
            {renderInline(content)}
          </h2>,
        );
      } else {
        blocks.push(
          <h3
            key={`h3-${blockKey++}`}
            className="mt-6 font-display text-base font-semibold tracking-tight text-ink sm:text-[17px]"
          >
            {renderInline(content)}
          </h3>,
        );
      }
      i += 1;
      continue;
    }

    // Blockquote / nota de transparência
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const joined = quoteLines.join(" ").trim();
      blocks.push(
        <div
          key={`q-${blockKey++}`}
          role="note"
          className="my-5 rounded-lg border border-primary-border bg-primary-tint/60 p-4 text-aux leading-6 text-ink-2"
        >
          {renderInline(joined)}
        </div>,
      );
      continue;
    }

    // Tabela Markdown
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|\s*[-:]+/.test(lines[i + 1].trim())
    ) {
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${blockKey++}`}
          className="my-5 overflow-x-auto rounded-lg border border-line bg-surface"
        >
          <table className="w-full min-w-[520px] border-collapse text-left text-aux">
            <thead>
              <tr className="border-b border-line bg-surface-2">
                {headers.map((header, idx) => (
                  <th key={idx} className="px-4 py-3 font-semibold text-ink">
                    {renderInline(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="align-top">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-4 py-3 leading-5 text-ink-2">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Lista não ordenada
    if (/^-\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^-\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^-\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${blockKey++}`}
          className="my-4 list-disc space-y-2 pl-5 text-body leading-6 text-ink-2"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Lista ordenada
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${blockKey++}`}
          className="my-4 list-decimal space-y-2 pl-5 text-body leading-6 text-ink-2"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Parágrafo (preserva quebras duplas de espaço no fim da linha como <br />)
    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("|") &&
      !/^---+$/.test(lines[i].trim()) &&
      !/^-\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paragraphLines.push(lines[i]);
      i += 1;
    }

    blocks.push(
      <p key={`p-${blockKey++}`} className="my-3.5 text-body leading-7 text-ink-2">
        {paragraphLines.map((pLine, idx) => {
          const hardBreak = /\s{2,}$/.test(pLine);
          const clean = pLine.trim();
          return (
            <React.Fragment key={idx}>
              {idx > 0 && !hardBreak ? " " : null}
              {renderInline(clean)}
              {hardBreak && idx < paragraphLines.length - 1 ? <br /> : null}
            </React.Fragment>
          );
        })}
      </p>,
    );
  }

  return blocks;
}

export function LegalDocumentPage({ slug }: { slug: LegalDocumentSlug }) {
  const { descriptor, markdown } = loadLegalDocumentMarkdown(slug);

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
                Documentação jurídica e institucional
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

      <div className="border-b border-line bg-surface">
        <div className="mx-auto max-w-5xl px-4 py-3 sm:px-6">
          <nav
            aria-label="Navegação entre documentos jurídicos"
            className="flex flex-wrap items-center gap-1.5"
          >
            {ORDERED_NAV_SLUGS.map((navSlug) => {
              const doc = LEGAL_DOCUMENTS[navSlug];
              const active = navSlug === slug;
              return (
                <Link
                  key={doc.route}
                  href={doc.route}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "inline-flex min-h-[34px] items-center rounded-md bg-primary-tint px-3 py-1.5 text-aux font-semibold text-primary"
                      : "inline-flex min-h-[34px] items-center rounded-md px-3 py-1.5 text-aux font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
                  }
                >
                  {doc.navLabel}
                </Link>
              );
            })}
            <Link
              href="/contato"
              className="inline-flex min-h-[34px] items-center rounded-md px-3 py-1.5 text-aux font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            >
              Contato e LGPD
            </Link>
          </nav>
        </div>
      </div>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <article className="rounded-xl border border-line bg-surface p-6 shadow-e1 sm:p-10">
          <div className="flex flex-wrap items-center gap-2 text-caption text-ink-3">
            <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 font-medium text-ink-2">
              Versão {descriptor.version}
            </span>
            <span>Atualizado em {descriptor.updatedAt}</span>
            <span>·</span>
            <span>Visualização informativa (não registra aceite automático)</span>
          </div>

          <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-ink sm:text-[32px] sm:leading-[38px]">
            {descriptor.title}
          </h1>
          <p className="mt-2 text-body leading-6 text-ink-2">{descriptor.description}</p>

          <div className="mt-6 border-t border-line pt-6">{renderMarkdownBlocks(markdown)}</div>
        </article>
      </main>

      <PublicLegalFooter />
    </div>
  );
}
