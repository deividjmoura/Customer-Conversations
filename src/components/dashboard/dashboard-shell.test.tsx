import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { getDemoDashboardData } from "@/lib/data/demo-data";
import { prettyPhone } from "@/lib/design";
import {
  DashboardShell,
  findConnectionForPhone,
  shouldAutoForceResetPairing,
} from "./dashboard-shell";
import LoginPage from "@/app/login/page";
import CadastroPage from "@/app/cadastro/page";
import DashboardLoading from "@/app/dashboard/loading";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

/**
 * Fumaça de renderização: garante que o workspace com dock monta com os dados
 * reais do contrato (DashboardData) e que as áreas principais existem no HTML.
 */
describe("DashboardShell", () => {
  const data = getDemoDashboardData();

  it("renderiza navegação, dock de abas e conversa selecionada sem empilhar o quadro ao lado", () => {
    const html = renderToString(
      <DashboardShell data={data} initialConversationId={data.conversations[0]?.id ?? null} />,
    );

    // Navegação simplificada, sem cabeçalho e filtros duplicados.
    expect(html).toContain('aria-label="Arquivadas"');
    expect(html).toContain('aria-label="Configurações"');
    expect(html).toContain('aria-label="Sair da conta"');
    expect(html).not.toContain("Atendimento");
    expect(html).not.toContain(">Filtros<");
    expect(html).toContain("Demonstração");
    expect(html).toContain('role="tablist"');

    // Conversa aberta: cabeçalho, aba ativa no dock e compositor
    const first = data.conversations[0];
    expect(html).toContain(first.customer_name);
    expect(html).toContain("Rascunho");
    expect(html).toContain("O envio fica disponível quando uma conta WhatsApp estiver conectada");
    expect(html).toContain("respostas rápidas");
    expect(html).toContain("Carregando mensagens e sincronizando dados...");
    expect(html).not.toContain("CONVERSA MINIMIZADA");
    expect(html).not.toContain("Ações da conversa");
    expect(html).not.toContain("Copiar telefone");
  });

  it("abre a caixa de conversas por padrão e mantém o quadro acessível", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    expect(html).toContain('aria-label="Caixa de conversas"');
    expect(html).toContain('aria-label="Área de conversa"');
    expect(html).toContain("Abrir quadro de atendimento");
    expect(html).toContain("Tudo");
    expect(html).toContain("Não lidas");
    expect(html).toContain("Grupos");
    const first = data.conversations[0];
    expect(html).toContain("Abrir informações de " + first.customer_name);
    expect(html).toContain(first.customer_name);
    expect(html).not.toContain(prettyPhone(first.customer_phone));
  });

  it("não renderiza controles administrativos no modo demonstração", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    expect(html).not.toContain("Conectar");
    expect(html).not.toContain("Etiquetas");
    expect(html).toContain("Demonstração — dados fictícios");
  });

  it("não expõe a funcionalidade Vendedores na interface", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    expect(html).not.toContain("Todos os vendedores");
    expect(html).not.toContain("Filtrar por vendedor");
  });
});

describe("DashboardLoading", () => {
  it("informa o carregamento dos dados enquanto mostra skeletons", () => {
    const html = renderToString(<DashboardLoading />);
    expect(html).toContain("Carregando conversas, mensagens e dados da sua conta...");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("animate-spin");
    expect(html).toContain("animate-pulse");
  });
});

describe("LoginPage", () => {
  it("explica o modo de demonstração quando o Supabase não está configurado", () => {
    const html = renderToString(<LoginPage />);
    expect(html).toContain("Entrar na conta");
    expect(html).toContain("Modo de demonstração");
    expect(html).toContain("Entrar no modo de demonstração");
    expect(html).not.toContain("E-mail");
    expect(html).not.toContain("Visão geral");
  });

  it("mantém um único h1 visível em todos os breakpoints (coluna aside some no mobile)", () => {
    const html = renderToString(<LoginPage />);
    // O h1 é o cartão "Entrar na conta" (visível no mobile); a manchete da
    // coluna institucional virou <p> — antes ela era o único h1 e desaparecia
    // abaixo de 1024px, deixando a árvore de títulos sem h1.
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<h1[^>]*>Entrar na conta/);
    expect(html).not.toMatch(/<h1[^>]*>Todas as conversas/);
    // Gradiente decorativo não pode referenciar variável CSS inexistente.
    expect(html).not.toContain("var(--info-tint)");
  });

  it("renderiza login exclusivamente por e-mail (sem senha ou login social) e rodapé jurídico quando o Supabase está configurado", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "chave-publica");
    try {
      const html = renderToString(<LoginPage />);
      expect(html).toContain("E-mail");
      expect(html).toContain('id="login-email"');
      expect(html).toContain("Enviar link de acesso");
      expect(html).not.toContain("Senha");
      expect(html).not.toContain('id="login-password"');
      expect(html).not.toContain('type="password"');
      expect(html).not.toContain("Google");
      expect(html).not.toContain("Modo de demonstração");
      expect(html).toContain("/privacidade");
      expect(html).toContain("/termos");
      expect(html).toContain("69.987.201/0001-20");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("CadastroPage", () => {
  it("diferencia Criar conta de Entrar, exige aceite explícito desmarcado e exibe rodapé jurídico", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "chave-publica");
    try {
      const html = renderToString(<CadastroPage />);
      expect((html.match(/<h1/g) ?? []).length).toBe(1);
      expect(html).toMatch(/<h1[^>]*>Criar conta/);
      expect(html).toContain('id="signup-email"');
      expect(html).toContain('id="signup-legal-consent"');
      expect(html).not.toContain("checked");
      expect(html).not.toContain('type="password"');
      expect(html).toContain("/termos");
      expect(html).toContain("/privacidade");
      expect(html).toContain("/uso-aceitavel");
      expect(html).toContain("/seguranca");
      expect(html).toContain("/contato");
      expect(html).toContain("69.987.201 DEIVID DE JESUS DE MOURA");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("decisão automática de forceReset no pareamento", () => {
  it("preserva sessões registradas desconectadas ou em erro (nunca envia forceReset automático)", () => {
    expect(
      shouldAutoForceResetPairing({
        connection_status: "disconnected",
        service_connected: false,
        service_registered: true,
      }),
    ).toBe(false);

    expect(
      shouldAutoForceResetPairing({
        connection_status: "error",
        service_connected: false,
        service_registered: true,
      }),
    ).toBe(false);
  });

  it("preserva sessões conectadas, estado desconhecido (serviço indisponível) e números novos", () => {
    expect(shouldAutoForceResetPairing(undefined)).toBe(false);
    expect(shouldAutoForceResetPairing(null)).toBe(false);
    expect(
      shouldAutoForceResetPairing({
        connection_status: "connected",
        service_connected: true,
        service_registered: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoForceResetPairing({
        connection_status: "disconnected",
        service_connected: false,
        service_registered: null,
      }),
    ).toBe(false);
  });

  it("habilita forceReset automático apenas quando o serviço confirma ausência de registro", () => {
    expect(
      shouldAutoForceResetPairing({
        connection_status: "disconnected",
        service_connected: false,
        service_registered: false,
      }),
    ).toBe(true);

    expect(
      shouldAutoForceResetPairing({
        connection_status: "pending",
        service_connected: false,
        service_registered: false,
      }),
    ).toBe(true);
  });

  it("localiza conexão existente mesmo com zero de operadora, formatação local ou variação de 9º dígito", () => {
    const connections = [
      { id: "main", phone_number: "+5547996162721" },
      { id: "second", phone_number: "+554792209877" },
    ];

    expect(findConnectionForPhone(connections, "(47) 99616-2721")?.id).toBe("main");
    expect(findConnectionForPhone(connections, "047 99616-2721")?.id).toBe("main");
    expect(findConnectionForPhone(connections, "47 9616-2721")?.id).toBe("main");
    expect(findConnectionForPhone(connections, "47 99220-9877")?.id).toBe("second");
    expect(findConnectionForPhone(connections, "11 98888-7777")).toBeUndefined();
  });
});

