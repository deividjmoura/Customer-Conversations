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
| Diálogos | Voltar fecha a camada superior; confirmações especiais podem ser excluídas do histórico. |
| Clipboard | UUID/identificador exato, Clipboard API e fallback DOM. |

## Integração de purga em staging

Os testes unitários não substituem os testes reais de integração exigidos para
o caminho destrutivo. Antes do merge/publicação, criar ambiente Supabase
isolado e executar com conexão artificial:

1. purga com serviço Baileys online;
2. timeout HTTP enquanto o processo continua;
3. serviço indisponível;
4. falha durante limpeza de sessão, Storage e banco;
5. retry depois de falha parcial e depois de reinicialização;
6. repetição idempotente;
7. confirmação de remoção de credenciais, objetos Storage, mensagens,
   conversas, registros e linha da conexão;
8. tentativa cross-tenant comprovando que nenhuma linha/objeto de outra
   organização é afetado.

Usar PostgreSQL real no staging e bucket de Storage isolado. Não executar
purga em conexões, contas ou organizações reais de produção.

## Estado desta entrega

Os testes descritos na tabela foram adicionados à branch
\`fix/connection-management-hardening\`. Até o momento em que o staging for
criado e os comandos/CI executados, eles não devem ser descritos como verdes.
A migration \`0043\` não está aplicada em produção.
