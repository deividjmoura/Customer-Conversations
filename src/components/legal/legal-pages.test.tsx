import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import PrivacidadePage from "@/app/privacidade/page";
import TermosPage from "@/app/termos/page";
import UsoAceitavelPage from "@/app/uso-aceitavel/page";
import SegurancaPage from "@/app/seguranca/page";
import DpaPage from "@/app/dpa/page";
import RetencaoExclusaoPage from "@/app/retencao-e-exclusao/page";
import ConsentimentoWhatsappPage from "@/app/consentimento-whatsapp/page";
import RespostaIncidentesPage from "@/app/resposta-a-incidentes/page";
import ContatoPage from "@/app/contato/page";
import { SUPPLIER_IDENTITY } from "@/lib/legal/supplier";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

describe("Páginas jurídicas públicas e rodapé institucional", () => {
  const pages = [
    { path: "/privacidade", render: () => renderToString(<PrivacidadePage />) },
    { path: "/termos", render: () => renderToString(<TermosPage />) },
    { path: "/uso-aceitavel", render: () => renderToString(<UsoAceitavelPage />) },
    { path: "/seguranca", render: () => renderToString(<SegurancaPage />) },
    { path: "/dpa", render: () => renderToString(<DpaPage />) },
    { path: "/retencao-e-exclusao", render: () => renderToString(<RetencaoExclusaoPage />) },
    { path: "/consentimento-whatsapp", render: () => renderToString(<ConsentimentoWhatsappPage />) },
    { path: "/resposta-a-incidentes", render: () => renderToString(<RespostaIncidentesPage />) },
    { path: "/contato", render: () => renderToString(<ContatoPage />) },
  ];

  it.each(pages)(
    "renderiza $path com h1 único, dados empresariais oficiais e zero links para arquivos .md brutos",
    ({ render }) => {
      const html = render();
      expect((html.match(/<h1\b/g) ?? []).length).toBe(1);
      expect(html).toContain(SUPPLIER_IDENTITY.legalName);
      expect(html).toContain(SUPPLIER_IDENTITY.cnpj);
      expect(html).toContain(SUPPLIER_IDENTITY.contactEmail);
      // Nenhum href deve apontar para .md bruto.
      expect(html).not.toMatch(/href="[^"]*\.md(?:#[^"]*)?"/i);
    },
  );

  it("explicita a tecnologia não oficial (Baileys) e a distinção Controlador/Operador nos textos", () => {
    const privacyHtml = renderToString(<PrivacidadePage />);
    const consentHtml = renderToString(<ConsentimentoWhatsappPage />);
    const dpaHtml = renderToString(<DpaPage />);

    expect(privacyHtml).toContain("baileys");
    expect(privacyHtml).toContain("Controladora");
    expect(privacyHtml).toContain("Operador");
    expect(consentHtml).toContain("não é a API oficial da Meta");
    expect(dpaHtml).toContain("69.987.201 DEIVID DE JESUS DE MOURA");
  });
});
