import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { getDemoDashboardData } from "@/lib/data/demo-data";
import { DashboardShell } from "./dashboard-shell";
import LoginPage from "@/app/login/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

/**
 * Fumaça de renderização: garante que o layout novo monta com os dados reais do
 * contrato (DashboardData) e que as áreas principais existem no HTML.
 */
describe("DashboardShell", () => {
  const data = getDemoDashboardData();

  it("renderiza navegação, quadro, colunas e conversa selecionada", () => {
    const html = renderToString(
      <DashboardShell data={data} initialConversationId={data.conversations[0]?.id ?? null} />,
    );

    // Navegação e cabeçalho contextual
    expect(html).toContain("Quadro");
    expect(html).toContain("Atendimento");
    expect(html).toContain("Filtros");
    expect(html).toContain("Demonstração");

    // Colunas do quadro (estados reais do modelo)
    for (const lane of ["Não lidas", "Em aberto", "Pendentes", "Concluídas"]) {
      expect(html).toContain(lane);
    }

    // Conversa aberta: cabeçalho, compositor e estado do rascunho
    const first = data.conversations[0];
    expect(html).toContain(first.customer_name);
    expect(html).toContain("Rascunho");
    // Sem envio no modo demonstração: motivo explícito no botão desabilitado.
    expect(html).toContain("O envio fica disponível quando uma conta WhatsApp estiver conectada");
    expect(html).toContain("respostas rápidas");
    // O menu de três pontinhos saiu do cabeçalho da conversa: copiar telefone
    // vive no painel de informações do cliente (ícone ao lado).
    expect(html).not.toContain("Ações da conversa");
    expect(html).not.toContain("Copiar telefone");
  });

  it("não renderiza controles administrativos no modo demonstração", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    // A ação de conectar saiu do cabeçalho e vive dentro da página Conexões.
    expect(html).not.toContain("Conectar");
    expect(html).not.toContain("Etiquetas");
    // O dock de ícones rotula o modo demonstração no avatar da navegação.
    expect(html).toContain("Demonstração — dados fictícios");
  });

  it("mostra o estado vazio quando nenhuma conversa está selecionada", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    expect(html).toContain("Selecione uma conversa");
  });

  it("não expõe a funcionalidade Vendedores na interface", () => {
    const html = renderToString(<DashboardShell data={data} initialConversationId={null} />);
    // Filtro de vendedor oculto no quadro (funcionalidade removida
    // temporariamente; lógica e dados preservados no modelo).
    expect(html).not.toContain("Todos os vendedores");
    expect(html).not.toContain("Filtrar por vendedor");
  });
});

describe("LoginPage", () => {
  it("explica o modo de demonstração quando o Supabase não está configurado", () => {
    const html = renderToString(<LoginPage />);
    expect(html).toContain("Entrar na conta");
    expect(html).toContain("Modo de demonstração");
    // A ação de entrada em demonstração é renderizada no servidor (não depende de hidratação).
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
