# Testes — gerenciamento de conexões e navegação

## Comandos de validação

Executar no checkout da branch:

\`\`\`bash
npm run check:changelog
npm run lint
npm run typecheck
npm test
npm run test:db
npm --prefix whatsapp-service test
npm run build
\`\`\`

O CI deve concluir os jobs de TypeScript/testes/build, testes do serviço
Baileys e auditoria PostgreSQL 16 multi-tenant/migrations. Nenhum job
vermelho pode ser ignorado; classificar falhas preexistentes e regressões.

O harness PostgreSQL aplica a ordem explícita de `supabase/migrations.order`;
o manifesto é validado contra todos os arquivos SQL locais. Isso é obrigatório
porque existem dois arquivos distintos com prefixo `0040` e a ordem remota
timestampada não corresponde à ordem alfabética dos nomes.

## Cobertura de regressão adicionada nesta entrega

| Área | Teste |
| --- | --- |
| Retry de purga concorrente | O retry com o mesmo UUID/telefone acompanha a Promise ativa e não repete a RPC destrutiva. |
| Nome de conexão | A RPC é chamada antes do pareamento; limite de 80 caracteres; nome opcional. |
| Renomeação | UUID real, admin, conexão da própria organização, bloqueio durante exclusão e remoção do rótulo. |
| Multi-tenant (PostgreSQL real) | `connection-display-name-audit.mjs` executa a RPC com os dois admins da fixture, prova recusa cross-tenant, papel member, limite de 80 caracteres, limpeza para NULL e bloqueio durante exclusão. |
| Lista de conexões | Nome personalizado e telefone aparecem juntos. |
| Dropdown/Select | Portal fora de ancestrais com overflow, posicionamento fixed, seleção e fechamento. |
| Voltar/Avançar | Navegação interna do dashboard não abre confirmação; sair da rota principal pede confirmação. |
| Logout | Route Handler só retorna sucesso após signOut; falha HTTP/rede mantém a interface no dashboard. |
| Diálogos | Voltar fecha a camada superior; confirmações especiais podem ser excluídas do histórico. |
| Clipboard | UUID/identificador exato, Clipboard API e fallback DOM. |

## Integração de purga sem infraestrutura hospedada adicional

O caminho destrutivo é validado com fixtures artificiais e recursos descartáveis:

1. PostgreSQL 16 descartável aplica o inventário completo pela ordem explícita e executa auditorias de RLS/tenant;
2. testes do runtime simulam sucesso, indisponibilidade, timeout, falha de sessão, falha de Storage/banco, retry e repetição idempotente;
3. filesystem temporário verifica remoção de diretórios de sessão, credenciais, journals e receipts;
4. fixtures comprovam que outra conexão, seus arquivos, mensagens e sessão permanecem intactos;
5. nenhuma chamada de teste usa conexões reais de clientes ou o banco/Storage de produção.

Quando Docker e Supabase CLI estiverem disponíveis localmente, pode-se complementar
com Supabase local e Storage local. Não criar projeto hospedado de staging. Se o
Storage local não estiver disponível, manter os testes com mocks controlados e
registrar explicitamente essa limitação; nunca substituir por teste destrutivo em
produção.

## Estado desta entrega

Os testes descritos na tabela foram adicionados à branch
\`fix/connection-management-hardening\`. No SHA
\`0f350ae2a05880ac124af95ee14042cd053d399f\`, os três jobs estavam aprovados:
Typecheck/tests/build, Baileys e PostgreSQL 16 multi-tenant/migration.
Commits posteriores atualizaram somente documentação e exigem nova execução do CI
no HEAD atual antes da aprovação final. A auditoria PostgreSQL inclui a migration
0043 e 16 verificações da RPC de nome. A migration \`0043\` ainda não está aplicada
em produção.
