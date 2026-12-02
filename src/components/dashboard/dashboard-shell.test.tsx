import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { getDemoDashboardData } from "@/lib/data/demo-data";
import { prettyPhone } from "@/lib/design";
import { DashboardShell } from "./dashboard-shell";
import LoginPage from "@/app/login/page";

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

    // Navegação, topo e dock de abas
    expect(html).toContain("Quadro");
    expect(html).toContain("Atendimento");
    expect(html).toContain("Filtros");
    expect(html).toContain("Demonstração");
    expect(html).toContain('role="tablist"');

    // Conversa aberta: cabeçalho, aba ativa no dock e compositor
    const first = data.conversations[0];
    expect(html).toContain(first.customer_name);
    expect(html).toContain("Rascunho");
    expect(html).toContain("O envio fica disponível quando uma conta WhatsApp estiver conectada");
    expect(html).toContain("respostas rápidas");
    expect(html).not.toContain("CONVERSA MINIMIZADA");
    expect(html).not.toContain("Ações da conversa");
    expect(html).not.toContain("Copiar telefone");
  });

  it("exibe todas as colunas do quadro quando a aba Quadro está ativa", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    for (const lane of ["Não lidas", "Em aberto", "Pendentes", "Concluídas"]) {
      expect(html).toContain(lane);
    }

    // Os cartões mantêm o atalho de informações e o nome do contato,
    // sem repetir o telefone abaixo da prévia da última mensagem.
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

describe("LoginPage", () => {
  it("explica o modo de demonstração quando o Supabase não está configurado", () => {
    const html = renderToString(<LoginPage />);
    expect(html).toContain("Entrar na conta");
    expect(html).toContain("Modo de demonstração");
    expect(html).toContain("Entrar no modo de demonstração");
    expect(html).not.toContain("E-mail");
  });

  it("renderiza formulário com campos rotulados quando o Supabase está configurado", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "chave-publica");
    try {
      const html = renderToString(<LoginPage />);
      expect(html).toContain("E-mail");
      expect(html).toContain("Senha");
      expect(html).toContain('id="login-email"');
      expect(html).toContain('id="login-password"');
      expect(html).not.toContain("Modo de demonstração");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
