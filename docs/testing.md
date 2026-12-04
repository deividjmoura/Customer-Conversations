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
Baileys e auditoria PostgreSQL 17 multi-tenant/migrations. Nenhum job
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

## Perfil do contato e navegação de recursos

- `ConversationComposerFocus` mantém o foco automático ao abrir/ativar uma conversa, mas aceita suspensão pelo painel de informações: ao abrir o perfil, desfoca somente o textarea do próprio compositor e não o refoca ao fechar o perfil.
- `ContactInfo` mantém as abas Mídia, Links e Documentos; cada aba renderiza seu próprio contêiner `overflow-x-auto`, com itens não encolhíveis, contenção de overscroll e indicador discreto de conteúdo lateral. Os links e componentes `AttachmentCard` permanecem com seus handlers originais.
- Testes de regressão em `conversation-composer-focus.test.tsx` cobrem suspensão, ausência de foco ao abrir o perfil, ausência de refoco ao fechá-lo e foco ao abrir uma conversa diferente.

## mediaKey em Base64

Os testes do journal verificam Base64 padrão e Base64url canônicos de 32 bytes, preservação como Buffer no WAL, recuperação de registros legados e rejeição de strings malformadas. A conversão é restrita ao campo `mediaKey`.

## Integridade de bytes no journal

Os testes de `whatsapp-service/src/ingestion-journal.test.js` também cobrem `Uint8Array` em `mediaKey`: escrita criptografada, leitura após reinício e recuperação compatível de WAL legado com objeto numérico de 32 bytes. Objetos numéricos não relacionados não são convertidos.

`whatsapp-service/src/ingestion-diagnostics.test.js` verifica que logs podem classificar `DECRYPTION_ERROR`, `mediaKeyKind` e `mediaKeyLength` sem incluir os bytes da chave.

## Recuperação de mídia Baileys sem WhatsApp real

`npm test` em `whatsapp-service` executa:
- `scripts/patch-baileys-media-reupload.test.mjs`: contrato do patch local, expiração `oe`, URL realmente solicitado, idempotência e falha fechada em versão/fonte inesperada;
- `src/expired-media-reupload.test.js`: implementação instalada da Baileys contra HTTP local, cobrindo 404, 410, 403 com `oe` vencido, 403 futuro e 500;
- `src/ingestion-diagnostics.test.js`: sanitização e rate limit de logs repetidos.

O servidor HTTP de teste é local e sintético. Nenhum número, conta, sessão, URL ou arquivo de cliente é usado. O endpoint renovado responde 500 de propósito para provar que o reupload foi solicitado e que a segunda URL foi consultada, sem depender de WhatsApp.

## Integração de purga sem infraestrutura hospedada adicional

O caminho destrutivo é validado com fixtures artificiais e recursos descartáveis:

1. PostgreSQL 17 descartável aplica o inventário completo pela ordem explícita e executa auditorias de RLS/tenant;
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
\`fix/connection-management-hardening\`. O SHA
\`2586fbc5be3c48aa68cfd95abb216dca43d38ae5\` passou nos três jobs:
- Typecheck, lint, 84 arquivos de teste / 652 testes e build de produção;
- Baileys: 273 testes aprovados;
- PostgreSQL 17 descartável: manifesto de 41 migrations validado e aplicado
  integralmente na ordem explícita; auditoria de purga com 88 verificações,
  rename com 16 verificações e auditorias RLS/tenant complementares.

A produção Supabase está em PostgreSQL 17.12. A migration `0043` foi aplicada
em 2026-12-04 como versão remota `20261204125357`; consulta pós-aplicação
confirmou a coluna, a RPC e a ausência de permissão para `anon`. Nenhuma conexão
real de cliente foi usada nos testes ou no rollout.


## Desempenho de entrada do painel

- A lista principal usa `conversations` com relações `customers`, `sellers`, `whatsapp_connections` e um único item mais recente de `messages`. Isso evita executar as subconsultas de contagem e de última mensagem da view `conversation_summaries` para todas as conversas.
- A quantidade total de mensagens é buscada apenas quando `CustomerInfoPanel` abre, por `GET /api/conversations/:id/messages?countOnly=1`. A rota exige `x-whatsapp-connection-id`, valida que a conversa pertence à conexão e deixa a RLS restringir a contagem à organização autenticada.
- O fallback de `router.refresh()` permanece como reconciliação a cada 60 segundos, somente com a aba visível. Eventos Realtime continuam atualizando a interface imediatamente; a busca de mensagens em conversas abertas mantém o polling já existente.
- Não há migration nem mudança de schema. A contagem e a listagem continuam sob RLS; o endpoint não retorna conteúdo de mensagens.


## Cabeçalho da conversa e nomes de contatos

- O cabeçalho mantém o clique no avatar/nome para abrir o perfil e o botão Voltar; a única ação à direita é a pesquisa do histórico carregado. Ações redundantes de galeria, menu, logout e divisão não devem reaparecer nesse cabeçalho.
- A resolução de nomes usa o registro do cliente como fonte principal em conversas diretas e o título do chat em grupos/listas de transmissão. Placeholders, strings vazias e valores que são apenas números não devem ocultar nomes válidos nem impedir o fallback para telefone formatado.
- Cobertura: `conversation-panel.media.test.tsx`, `conversation-display-name.test.tsx` e `src/lib/whatsapp/contact-name.test.ts`.
- Nenhuma migration, política RLS, fluxo de autenticação, integração Baileys ou configuração Railway é alterada por esta correção.


## Realtime, carregamento e nomes de contatos

- O dashboard mantém um único canal Realtime global para mensagens e conversas. Eventos de mensagens atualizam o cache do chat aberto e a prévia da caixa localmente; mensagens recebidas não devem disparar router.refresh() do dashboard inteiro.
- Atualizações de conversas reconciliam unread_count e last_message_at localmente. Alterações somente de metadados (como nome do cliente sincronizado) atualizam conversations.updated_at pela migration 0044_contact_name_sync_realtime.sql e provocam refresh para reler a relação customers.
- O fallback de mensagens é executado apenas com a aba visível e em intervalo de 60 segundos. Ele não deve exibir skeleton sobre mensagens em cache; chamadas simultâneas para a mesma conversa compartilham uma única requisição.
- src/app/dashboard/loading.tsx comunica o carregamento da rota. ConversationPanel exibe skeleton com status acessível enquanto a primeira página de mensagens ainda não existe.
- O serviço Baileys sincroniza nomes a partir de contacts.*, messaging-history.set.chats, chats.upsert e chats.update. Os testes cobrem JID PN/LID, nomes de chat, descarte de grupos como clientes e preservação do fluxo de mensagens.
- A migration 0044_contact_name_sync_realtime.sql atualiza somente clientes da própria organização/conexão, preserva name_source='manual' e toca updated_at apenas nas conversas ligadas aos clientes efetivamente alterados. O audit contact-name-sync-audit.mjs cobre tenant, conexão e nome manual.
- Testes unitários: src/lib/whatsapp/realtime-inbox.test.ts, src/components/dashboard/dashboard-shell.test.tsx, whatsapp-service/src/multi-session-runtime.test.js e whatsapp-service/src/normalize.test.js.

- No boot, a sessão legada configurada no volume só é ignorada quando uma listagem não vazia e confirmada de conexões não contém seu ID. Se a listagem falhar ou vier vazia, mantém-se o fallback legado para compatibilidade; conexões válidas listadas continuam sendo restauradas normalmente.

- O sincronizador também extrai pushName/verifiedBizName de mensagens recebidas em chats diretos e atualiza o cadastro em segundo plano; não espera a RPC para concluir a ingestão da mensagem. Grupos, transmissões, mensagens próprias e valores que parecem telefones são descartados.
