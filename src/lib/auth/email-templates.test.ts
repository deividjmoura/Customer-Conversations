import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPLIER_IDENTITY } from "@/lib/legal/supplier";

const templatesDir = path.join(process.cwd(), "supabase", "templates");

function readTemplate(fileName: string): string {
  return readFileSync(path.join(templatesDir, fileName), "utf8");
}

describe("Templates transacionais de autenticação por e-mail", () => {
  it.each([
    ["magic-link.html", "magic-link.txt"],
    ["confirm-signup.html", "confirm-signup.txt"],
  ])("valida estrutura profissional, responsividade e ausência de rastreamento em %s / %s", (htmlFile, txtFile) => {
    const html = readTemplate(htmlFile);
    const text = readTemplate(txtFile);

    // Assunto/título e CTA exigidos
    expect(html).toContain("Seu acesso ao Customer Conversations");
    expect(html).toContain("Acessar minha conta");
    expect(text).toContain("Seu acesso ao Customer Conversations");
    expect(text).toContain("Acessar minha conta");

    // Placeholder exclusivo de link mágico ({{ .ConfirmationURL }}), sem misturar {{ .Token }}
    expect(html.match(/\{\{\s*\.ConfirmationURL\s*\}\}/g)?.length).toBeGreaterThanOrEqual(2);
    expect(text).toContain("{{ .ConfirmationURL }}");
    expect(html).not.toContain(".Token");
    expect(text).not.toContain(".Token");

    // Responsividade mobile e avisos de segurança
    expect(html).toContain('name="viewport"');
    expect(html).toContain("@media only screen and (max-width: 600px)");
    expect(html).toContain("Nunca encaminhe este e-mail nem compartilhe o link");
    expect(html).toContain("ignore esta mensagem");

    // Sem scripts, pixels de rastreamento ou imagens externas
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html.toLowerCase()).not.toContain("<img");
    expect(html.toLowerCase()).not.toContain("utm_");

    // Identificação empresarial completa no rodapé
    for (const content of [html, text]) {
      expect(content).toContain(SUPPLIER_IDENTITY.legalName);
      expect(content).toContain(SUPPLIER_IDENTITY.cnpj);
      expect(content).toContain(SUPPLIER_IDENTITY.contactEmail);
    }
  });
});
