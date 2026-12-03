# Caixa de entrada por conexão — investigação e revisão

Data da investigação: 2026-12-03. Base: `9de8a18333945dd94da26b87221c27679222a501`.
Branch da sessão: `arena/7f07441e-customer-conversations` (fixada pelo Arena; não foi criada outra branch).

## Estado inicial verificado antes de implementar

- `origin/main` foi buscada e corresponde à base; árvore inicialmente limpa.
- Última execução CI da main: `47049690404`, sucesso (jobs de aplicação, serviço e PostgreSQL).
- PR aberto #95: menu de notificações mobile; este trabalho não altera `notification-center.tsx`.
- PRs relacionados já integrados: #87 (journals/identidade), #84 (isolamento de grupos), #94/#93 (autorização de envio tipado), #92 (overlays/mobile).
- Não havia arquivamento no schema nem na UI. Status open/pending/resolved/closed é fluxo de atendimento, não arquivamento.
- `package.json` não tinha `check:changelog`, `audit` ou `test:db`; adicionados comandos reproduzíveis. `audit` cobre aplicação e serviço.
- Não houve acesso ao banco, logs, storage, credenciais ou journals de produção. A mensagem recebida não contém arquivo de captura de tela acessível; ajustes seguem o design existente, não uma comparação visual com anexo.

## Evidências de atribuição e reconexão

| Camada | Evidência no código/schema da base | Conclusão / limite |
| --- | --- | --- |
| Conversa | `0001_init_schema.sql`: FK `conversations.whatsapp_connection_id`; `0031_whatsapp_group_broadcast_chats.sql`: unique `(organization_id, whatsapp_connection_id, chat_jid)` | Mesmo contato/grupo pode ter conversas independentes em dois telefones. FKs individuais não garantem igualdade de tenant entre todas as entidades. |
| Mensagem | `0001`, `0011`, `0021`: FK para conversa, unique `(conversation_id, external_message_id)`, `source=live/history` | `source` distingue modo de ingestão, NÃO a conta; não existia origem independente na mensagem. ID externo igual em dois telefones não prova corrupção. |
| Ingestão atual | `0034_ingestion_validation_diagnostics.sql`, função `ingest_baileys_message_v3` | Resolve org/seller a partir do ID explícito da conexão, faz upsert pela conexão+JID e deduplica dentro da conversa. Replay não troca conversa da mensagem. |
| Serviço | `multi-session-runtime.js`: `WhatsAppSession.connectionId`, `ingest`, `processJournalRecord`, `persistEvent`; `supabase.js: ingest` | Ambos os fluxos usam o ID da sessão. A chave do journal contém conexão, chat e ID externo. Replay usa o ID gravado no payload, não uma conexão global/default. |
| Conta real | `handleOpen`, `lifecycle.js:buildIdentityDecision`, `identity.js:ownerIdentityMatchesPhone` | Compara PN JID autenticado com telefone completo configurado (variante brasileira com/sem nono dígito); LID sozinho não comprova conta. Os handlers assíncronos podiam chegar antes da validação de abertura. |
| Reconectar | `0018_connection_lifecycle.sql: ensure_whatsapp_connection`, `disconnect_whatsapp_connection` | Desconectar preserva registro, mensagens e credenciais; ensure resolve telefone normalizado completo dentro da org e reutiliza o UUID. |
| Proibição de troca | `0022_prevent_whatsapp_connection_phone_reassignment.sql` e `0026_global_whatsapp_phone_uniqueness.sql` | Mesmo ID com outro telefone é rejeitado; unicidade global fecha corrida. Isto não prova a correção de dados anteriores: a `0013` permitia reescrever telefone. |
| Exclusão | `0023_crm_notes_workflow_and_safe_connection_delete.sql` | Conexão com conversas não é apagada pela operação segura. Não se deve recriar conexão histórica para resolver apresentação. |
| View/UI | View de `0031` não continha ID; `data/conversations.ts` fazia select sem filtro; `design.ts` filtrava telefone só no quadro | Mistura de listas/contadores/dock era possível mesmo quando a atribuição no banco estava correta. Corrigir UI não corrige dados antigos. |

## Implementação

### Consulta e interface

- `inbox-scope.ts` resolve somente IDs cadastrados e visíveis por RLS. Preferência válida → primeira conectada → primeira cadastrada → vazio. Não existe escopo implícito “Todos”.
- Cookie `cc-inbox-<auth.user.id>`, SameSite=Lax, um ano e Secure no HTTPS, guarda somente o UUID; nunca serve de autorização. Preferência isolada entre usuários do navegador, não sincronizada entre dispositivos. A URL explícita tem precedência para notificações e navegação. Cookies inválidos/de outra organização são descartados na resolução.
- `getDashboardData` consulta a view com `eq`/`in(whatsapp_connection_id)` conforme o contrato de escopo explícito e predicado `archived_at` antes de carregar conversas. Links de etiquetas só das conversas retornadas. Conexões vêm da tabela de conexões, inclusive vazias.
- Seletor nativo sempre visível, com navegação por teclado e lista rolável do sistema, testado com 25 opções. Nome do vendedor/equipe e telefone completo diferenciam conexões; telefone não é chave. Sem sufixo repetido no cartão.
- Troca invalida ações imediatamente, oculta dock/painéis e navega. A página remonta o workspace com chave por conexão/arquivamento/conversa explícita: seleção, minimizadas, caches, split e painéis laterais não atravessam o escopo.
- Pesquisa, quadro, filtros, contadores, badge de não lidas e título da aba recebem somente conversas do escopo atual. O contador administrativo de conexões com erro também usa a conexão selecionada.
- Leitura, texto, mídia e encaminhamento conferem a conversa no escopo em memória; requisições informam `x-whatsapp-connection-id`. Rotas validam esse escopo sob RLS antes de executar as autorizações/RPCs existentes. Encaminhamento valida origem E destino. Cabeçalho é opcional para compatibilidade com clientes legados da API; não é autorização e não remove verificação de tenant/admin das RPCs.

### Realtime e notificações

- O canal de conversas aplica a política central de IDs selecionados antes de agendar refresh. Assinaturas dos chats são por ID de conversa e callbacks descartam origem/conversa divergente ou escopo invalidado. Polling continua como fallback de dados, sem alertas sintéticos.
- Mensagens globais continuam recebidas sob RLS, mas **somente conexões selecionadas** podem gerar som/desktop ou refresh provocado pelo evento. A revisão de escopo `single`/`multiple`/`all` e o contrato para a interface estão em [phone-scope-notifications.md](./phone-scope-notifications.md). Evento referencia `conversation_id`; metadados de origem são resolvidos na conversa (endpoint `/scope`) quando não estão no inbox. Não se deduz origem por nome/telefone/sufixo.
- Notificações mostram origem; clique válido muda URL/conexão/arquivamento antes de abrir a conversa validada no servidor. Ao trocar escopo/usuário, alertas existentes são fechados e seus callbacks antigos perdem validade.
- Regra explícita de contadores: título/topo/quadro = somente o escopo selecionado (ou arquivadas quando nessa visão). Alertas globais só são permitidos no modo explícito `all`; em `single`/`multiple`, conexões não selecionadas não produzem som/desktop.

### Arquivar/restaurar

- `archived_at` independente de `status`; RPC `set_conversation_archived(conversation, connection, archived)` SECURITY INVOKER com RLS de organização e privilégio UPDATE apenas da nova coluna (mais privilégios de workflow já existentes).
- Arquivar é idempotente e preserva timestamp inicial; restaurar define NULL. Nenhuma mensagem ou metadado de conversa é apagado. Entradas novas NÃO desarquivam automaticamente.
- Ícone discreto e tooltip/rótulo acessível no cartão; botão “Arquivadas” mantém a mesma conexão e permite restaurar pelo ícone. Atualização de conversa propaga pelo realtime.

### Integridade futura — não é reparo histórico

- `0038_connection_scoped_inbox.sql` mantém a ordem das colunas antigas e acrescenta ID e arquivamento ao fim da view via CREATE OR REPLACE, preservando dono/grants e `security_invoker=true`. Não substitui RLS nem amplia SELECT.
- Nova coluna `messages.origin_connection_id` é preenchida a partir do parâmetro explícito da RPC v3, na mesma transação que insere a mensagem. Replay deduplicado não atribui retroativamente uma origem a registros legados.
- Triggers bloqueiam mover mensagem entre conversas/tenants/origens e trocar identidade (org/conexão/JID) da conversa. Inserts de mensagens validam tenant da conversa e da conexão, além da origem quando disponível. Nenhuma validação faz backfill/correção de linhas existentes.
- Na ingestão bruta, o journal captura PN/LID do proprietário observado no socket (ou credenciais da própria sessão se socket ainda não tem usuário). Antes da RPC, esse proprietário é comparado à identidade configurada da conexão. Tanto live quanto history seguem a mesma regra. Um socket futuro não legitima um lote que veio de outra conta.
- **Compatibilidade operacional importante:** journals brutos anteriores a esta versão, sem `ownerJids`, permanecem pendentes; NÃO herdam a identidade da conta reconectada. Preservar arquivos e chave, levantar evidência e revisar antes de atualizar o serviço. Não apagar journal para eliminar pendência. Eventos sem PN comprovável também permanecem pendentes. Isso é proteção de origem, não correção de mídia nem mudança de pareamento/armazenamento de credenciais.
- Eventos normalizados de envio já passam pela autorização de destino existente. Caminhos legados fora da RPC v3 podem continuar com origem NULL; o relatório não os chama de comprovados.

## Auditoria histórica disponível (somente leitura)

Arquivo: `supabase/rls-audit/history-origin-report.sql`.

Executar SOMENTE em snapshot offline autorizado/read replica, com papel de auditoria somente leitura e cobertura adequada de tenants. A transação é REPEATABLE READ READ ONLY. Não usa nomes, conteúdo ou sufixos como evidência. Funciona antes/depois de 0038 usando `to_jsonb` para a coluna opcional.

O relatório separa:
1. **Confirmados estruturais:** tenant da conversa diferente da conexão/seller/cliente; tenant da mensagem diferente da conversa; origem explicitamente registrada diferente da conexão atual. Não afirma qual telefone original é correto.
2. **Suspeitos:** ID externo repetido em mais de um chat dentro da mesma conexão; requer investigação, pois pode ser reutilização legítima. Duplicação da chave conexão+JID também é reportada (o índice atual deveria impedir).
3. **Inconclusivos:** mensagens sem origem independente. Conta por `source` é contexto, não prova de conta. Mesmo chat em conexões diferentes é esperado e não é marcado como corrupção por si só.

Detalhes de cada seção têm limite de 500 registros e totais separados; duplicações de conversa normalmente são zero pelo índice. Relatório pode conter identificadores sensíveis; não commitar resultados de clientes.

Comparação posterior deve usar UUID da sessão, proprietário autenticado, JID canônico, ID externo e recibo/journal com cadeia de custódia confiável. Journals são filas de retry, não um log completo de todo histórico (entradas bem sucedidas são removidas). Sem esses arquivos/logs não é possível validar a origem de toda mensagem antiga.

### Resultado desta sessão

| Ambiente | Confirmados | Suspeitos | Inconclusivos |
| --- | --- | --- | --- |
| Produção/dados reais | **Não auditado** — nenhum acesso/snapshot fornecido | Não determinado | Origem antiga não pode ser atestada só pelo schema |
| PostgreSQL 16 descartável | Inconsistência deliberada da fixture (conversa org A → conexão org B) detectada | SQL exercitado em dados sintéticos | Mensagens legadas sintéticas sem origem detectadas |

**Nenhuma mensagem real foi movida, excluída ou reatribuída. Não foi implementado reparo histórico, pois não há evidência por registro que o justifique.** Se auditoria real confirmar necessidade, criar proposta separada com evidências, mapeamento aprovado, backup de valores originais, dry-run, reversão e idempotência. Os triggers de identidade exigem procedimento privilegiado explícito e revisado; não desabilitá-los genericamente em produção.

## Verificação e adoção

- Testes de componente: mesmo grupo/contato, 25 conexões, vazio, filtros/contadores, preferência por usuário, dock/minimizadas/split/painel, bloqueio de callback antigo, cabeçalhos de leitura/envio, origem realtime/notificações, arquivar/restaurar, ausência de sufixo.
- Testes PostgreSQL 16: migrations completas, RLS/grants/view invoker, mesmo contato e grupo em duas conexões da mesma org, replay history/live, origem explícita, identidades imutáveis, reconectar sem novo UUID, arquivar persistente/restaurar sem perda e bloqueio entre organizações.
- Testes do serviço: conta incompatível em live/history, credenciais antigas não sobrepõem dono do socket, replay não assume conta nova, journal antigo inconclusivo preservado; suíte anterior também executada.
- Testes DOM em larguras mobile/desktop não substituem validação visual em navegador real. Não foi feita comparação pixel a pixel ou teste E2E contra WhatsApp/Supabase reais.
- `npm run test:db` usa somente PostgreSQL descartável em `127.0.0.1:55432` (user `user`, senha local via PGPASSWORD ou `audit`), cria banco temporário exclusivo, aplica bootstrap/migrations e remove apenas esse banco ao terminar. Nunca lê DATABASE_URL nem projeto Supabase vinculado. CI usa PostgreSQL 16 descartável e o mesmo novo teste de contrato.
- Aplicar primeiro a migration apenas em ambiente de revisão homologado, depois revisar journals pendentes antes da versão do serviço. Não houve aplicação de migration em produção, deploy ou merge nesta tarefa.

## Arquivos principais e resultados locais

| Área | Arquivos |
| --- | --- |
| Schema | `supabase/migrations/0038_connection_scoped_inbox.sql` (única migration nova) |
| Dados/tipos/escopo | `src/lib/data/conversations.ts`, `src/lib/inbox-scope.ts`, `src/lib/types.ts`, fixture demo |
| UI | `src/app/dashboard/page.tsx`, `dashboard-shell.tsx`, `top-bar.tsx`, `conversation-board.tsx`, `conversation-card.tsx` |
| APIs | Novas rotas `archive` e `scope`; guard de conexão nas rotas existentes de mensagens, leitura, mídia e encaminhamento; `mark-conversation-read.ts` |
| Ingestão | `whatsapp-service/src/multi-session-runtime.js` e testes (sem alteração de pareamento/credenciais) |
| Auditoria/testes | Relatório SQL, `connection-inbox-audit.mjs`, harness descartável `scripts/test-db.mjs`, testes de UI/consulta/guards/API; fixtures antigas atualizadas para o campo obrigatório de conexão |
| Entrega/CI | `CHANGELOG.md`, `scripts/check-changelog.mjs`, `package.json`, workflow CI, `.gitignore`, este relatório |

Verificações locais executadas em 2026-12-03 (PostgreSQL 16.16 descartável):

| Comando | Resultado |
| --- | --- |
| `npm run check:changelog` | Passou |
| `npm run lint` | Passou |
| `npm run typecheck` | Passou |
| `npm run audit` | Zero vulnerabilidades na aplicação e no serviço |
| `npm test` | 433 testes passaram (64 arquivos) |
| `npm test --prefix whatsapp-service` | 205 testes passaram |
| `npm run test:db` | 151 verificações: 71 RLS, 18 grupos/listas, 22 contrato de ingestão, 40 conexão/inbox; relatório de origem também exercitado |
| `npm run build` | Passou |
| `git diff --check` | Passou |

Avisos não bloqueantes observados: ambiente de testes anterior emite avisos React `act` em um teste de notificações; webpack emite aviso de serialização de strings grandes. Não foram tratados como parte deste escopo.


## Cache de identidade configurada do serviço (revisão PR #97)

- Causa: `processJournalRecord()` consultava `get_baileys_connection_identity` para **cada** registro bruto, além das consultas de abertura/pareamento. O adapter/RPC não foi alterado.
- O runtime mantém uma entrada **na sessão de um único connection ID**: promise compartilhada para consultas concorrentes e telefone cadastrado válido por até **60 segundos após o sucesso**. Não armazena uma autorização global do dono e não usa cache persistente. Valor ausente/inválido, erro ou timeout não produz cache válido; não há fallback para valor expirado.
- Substituir socket ou objeto de auth state invalida a entrada; atualizações normais de credenciais no mesmo objeto não causam uma RPC por evento. Início de socket, reconnect, disconnect, reset/reset de auth, pareamento e shutdown também invalidam. A validação anterior ao pareamento sempre consulta novamente antes de qualquer limpeza de credenciais. Exclusão de cadastro cerca/remove a sessão.
- Cada entrada captura sessão, socket, auth state e geração. Respostas tardias falham sem preencher nem apagar a entrada mais nova. A tentativa de ingestão confere a entrada depois do lookup e novamente após enriquecimento assíncrono, imediatamente antes de chamar `ingest`. Chamadas de ingestão já despachadas não podem ser canceladas retroativamente.
- Reconfiguração local pode chamar `runtime.invalidateConfiguredIdentity(connectionId)`; fluxos existentes de reconexão/pareamento já fazem a invalidação. **Não existe assinatura de alterações externas no Supabase neste serviço**: uma edição direta de cadastro fora desses fluxos será percebida na próxima consulta, no máximo ao expirar o TTL (não é invalidação instantânea). Não há mudança de API, SQL, RLS ou configuração Railway nesta revisão.
- Cada replay compara o telefone com os **`ownerJids` originais do próprio registro**, mesmo com cache quente. Ausência de evidência PN/LID-only continua pendente; o socket atual nunca substitui evidência ausente ou divergente. Falha de consulta fica `identity_unavailable`; divergência de dono continua `identity_mismatch` (registro bruto mantém o código externo `ingestion_origin_unverified`).
- Cobertura nova em `whatsapp-service/src/configured-identity-cache.test.js`: reutilização live/history/abertura, concorrência, isolamento de conexões, TTL/reconfiguração, troca/reuso de socket e auth, ciclo de vida, falhas/timeouts e conclusão tardia, troca de sessão durante lookup/enriquecimento, donos divergentes/LID-only e preservação durável de registros inconclusivos. Apenas fixtures sintéticas e diretórios temporários exclusivos; nenhum journal real, chave, sessão WhatsApp ou dado histórico é alterado.

Validação local desta revisão: `npm test --prefix whatsapp-service` **241/241** (25 novos); `npm run lint`, `npm run typecheck`, `npm run check:changelog` e `git diff --check` passaram; `npm run audit` encontrou **zero vulnerabilidades** tanto na aplicação quanto no serviço. Não houve alteração em app/UI, dependências, adapter Supabase ou SQL; testes/build/E2E da aplicação não foram repetidos localmente nesta revisão exclusivamente do serviço (a CI do PR executa suas verificações próprias).
