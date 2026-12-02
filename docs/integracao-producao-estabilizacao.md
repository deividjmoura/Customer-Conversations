# Relatório de integração: estabilização + redesign → produção

Branch de integração: `integration/stabilization-production-sync-agent`
Base: `feat/multi-whatsapp-accounts-and-conversations-features` @ `15ccd23e290be2aa87e5c1314de3d863fcb34794`
Merge source: `arena/5419a3a8-customer-conversations` @ `cb764ca671481a6c099c6a8ae107e3535531842f` (contém o commit visual `cb764ca`)
Merge-base comum: `2e803ea1f556d6fb0492cb41e4fde79a929b45a4` (main)

Nenhuma operação foi executada em Supabase de produção, Railway, volumes,
sessões WhatsApp ou dados reais. Todas as validações de banco usaram um
PostgreSQL local isolado (volume `/tmp`), com stubs equivalentes ao ambiente
Supabase (roles `anon`/`authenticated`/`service_role`, `auth.uid()`,
`supabase_realtime`).

## 1. Funcionalidades integradas

### WhatsApp (multi-contas)
- Pareamento de múltiplas contas por telefone com sessões independentes
  (`MultiSessionRuntime` + `WhatsAppSession`, diretórios isolados por UUID).
- Preservação da sessão principal `+5547996162721`: `WHATSAPP_CONNECTION_ID`
  continua na **raiz do volume**; nada é movido ou recriado.
- Reuso de registro existente por telefone (`ensure_whatsapp_connection`),
  sem duplicar números nem reescrever conexões.
- Desconexão individual sem apagar registro/credenciais (`session.disabled`),
  reconexão e reset com responsabilidades distintas (`confirm` explícito).
- `WHATSAPP_MULTI_SESSION` (padrão ativo) e `WHATSAPP_MANAGED_CONNECTION_IDS`
  para evitar split-brain entre deployments.
- Compatibilidade de layout: sessão secundária já pareada pelo runtime antigo
  de produção (`$AUTH_DIR.connections/<uuid>`) continua válida.

### Mensagens
- Persistência de recebidas e enviadas (`ingest_baileys_message_v2`), com
  fallback automático para a v1 (12 parâmetros) durante o rollout.
- Coluna `source` aceita somente `live`/`history`; outbound é gravado como
  `live` com `direction=outbound` no evento.
- Histórico sincronizado (`history`) **não** incrementa não lidas.
- Deduplicação estável por `(conversation_id, external_message_id)`.
- Paginação por cursor `(sent_at, id)` com `hasMore/nextBefore/nextBeforeId`.
- Contagem de não lidas idempotente (`mark_conversation_read`).
- Atualização em tempo real via Realtime (conversas, mensagens e conexões).

### Correção crítica de outbound com `requestId`
- `messages.upsert` com `requestId`: mensagens com `key.fromMe === true`
  são persistidas como `live` (outbound); placeholders sem conteúdo são
  descartados; `notify`/`append` seguem o fluxo normal. Coberto por testes.

### Envio de mensagens (`/send`)
- Runtime: `POST /send` (contrato de produção `{connectionId, phone, text}`
  → `{accepted, messageId}`) e `POST /connections/<id>/send`.
- `WhatsAppSession.sendText`: valida sessão conectada, envia pela sessão do
  `connectionId` (nunca pela de outra conta), persiste antes de confirmar e
  retorna erros específicos (`session_not_connected`, `send_failed`,
  `send_persist_failed`, `send_message_id_missing`, `send_persist_unverified`).
- App: `POST /api/conversations/[id]/messages` mantido da produção (origem
  same-origin, admin-only, telefone/conta resolvidos da conversa autorizada,
  auditoria `record_admin_access`) convivendo com o GET paginado da
  estabilização no mesmo arquivo.
- Interface: compositor do redesign com envio real (Enter envia,
  Shift+Enter quebra linha, falha mantém o rascunho). Selecionar resposta
  rápida **nunca** envia — apenas preenche o campo.

### Conversas
- Etiquetas: CRUD com RLS por organização, associação a conversas, filtros
  no quadro (`conversation_tags` + `conversation_tag_links`).
- Respostas rápidas por organização com autocomplete `/`, navegação por
  teclado (↑ ↓ ↵ ⇥ esc) e botão “/” no compositor.
- Filtro por número WhatsApp preservado da produção (TopBar do redesign).

### Interface (redesign completo)
- Design system com tokens semânticos (`src/lib/design.ts`,
  `tailwind.config.ts`, `globals.css`), tipografia Inter local
  (`@fontsource-variable/inter`) e ícones Lucide.
- Dashboard novo: `app-sidebar` recolhível, `top-bar` contextual, quadro de
  conversas (colunas Não lidas/Em aberto/Pendentes/Resolvidas), cards,
  painel de conversa com drawer de informações, `connections-panel`,
  `tag-manager`, `quick-reply-manager`, login redesenhado.
- Modo demonstração explícito (dados fictícios rotulados), sem controles
  administrativos falsos; nada de conteúdo gerado em modo produção.

## 2. Conflitos resolvidos (13 arquivos)

| Arquivo | Resolução |
| --- | --- |
| `whatsapp-service/src/multi-session-runtime.js` | Arquitetura nova (classes) + `/send` (produção) portado para `WhatsAppSession.sendText`/`runtime.send`; correção `requestId`; métricas outbound; compat de diretórios. |
| `whatsapp-service/src/multi-session-helpers.js` | Versão nova (superset) + `resolveAuthDir` com fallback do layout de produção + ação `send` em `CONNECTION_ACTIONS`. |
| `whatsapp-service/src/index.js` | Servidor novo (rotas escopadas por conexão) + `POST /send` legado e escopado, com `PairingError` → HTTP. |
| `whatsapp-service/src/supabase.js` | Assinaturas novas `ingest(connectionId, event)` / `setStatus(connectionId, status)` com RPC v2 + fallback v1 (404). |
| `whatsapp-service/src/supabase.test.js` | Testes novos + cobertura de produção (escopo por conexão, grant de serviço) adaptada à assinatura nova. |
| `whatsapp-service/src/multi-session-helpers.test.js` | Testes novos + testes de produção (diretórios/UUID) adaptados, incluindo compat de layout e `send`. |
| `whatsapp-service/src/multi-session-runtime.test.js` | Testes novos + cenário completo de produção (restaurar, parear 2ª conta, enviar, reset protegido) e outbound `requestId`. |
| `src/app/api/whatsapp/pairing/route.ts` | Versão da estabilização (guard admin com same-origin, `ensure_whatsapp_connection`, rota escopada no serviço com fallback legado) + mapeamento dos erros novos (`phone_reassignment_not_allowed`, `invalid_account_type`). Semântica de reuso por telefone da produção preservada via RPC `ensure`. |
| `src/app/api/whatsapp/pairing/route.test.ts` | Suíte da estabilização (9 casos) que cobre os cenários da produção (cross-site, serviço indisponível preservando conexão). |
| `src/app/api/conversations/[id]/messages/route.test.ts` | GET paginado (estabilização) + POST de envio (produção, com origem/autorização/contrato) + caso novo de erro específico do serviço. |
| `src/components/dashboard/dashboard-shell.tsx` | Redesign completo + `handleSendMessage` da produção + canal Realtime de `whatsapp_connections` + passagem do envio ao painel. |
| `src/components/dashboard/conversation-list.tsx` | Removido (substituído pelo quadro/cards do redesign). Funcionalidade de filtro por telefone recriada no `top-bar` (`connectionPhone`). |
| `src/components/dashboard/message-viewer.tsx` | Removido (substituído por `conversation-panel` + `message-composer`). Envio real recriado no compositor do redesign. |

Arquivos sem conflito direto, mas com integração sensível:
- `src/app/api/conversations/[id]/messages/route.ts` (auto-merge): GET paginado
  + POST de envio no mesmo arquivo — verifico manualmente e por testes.
- Migrations com numeração colidente — renumeradas (seção 3).

## 3. Migrations (renumeração)

A produção já tinha `0016_list_baileys_connections.sql` e
`0017_whatsapp_connection_realtime.sql`. Numeração final:

| Migration | Origem | Novo número |
| --- | --- | --- |
| `connection_lifecycle` | estabilização (era 0016) | **0018** |
| `conversation_tags` | estabilização (era 0017) | **0019** |
| `quick_replies` | estabilização (era 0018) | **0020** |
| `message_history_and_pagination` | estabilização (era 0019) | **0021** |
| `prevent_whatsapp_connection_phone_reassignment` | migration local não publicada (era 0020) — recriada | **0022** |

Notas técnicas:
- `0018` descarta a `list_baileys_connections()` da produção e recria como
  **superconjunto**: devolve `connection_id/auto_connect` (contrato novo) **e**
  preserva `id/account_type` (contrato antigo da 0016). O runtime novo lê
  `row.connection_id ?? row.id`; o runtime antigo em produção lê `item.id` e
  `connection.account_type` — nenhum dos dois precisa de alteração de código,
  e a restauração (inclusive a sessão principal) sobrevive a reinicialização
  do serviço antigo após a aplicação das migrações. Validado em PostgreSQL
  isolado (59/59 asserções) e por testes de contrato estáticos + comportamen-
  tais no whatsapp-service.
- `0022` implementa exatamente a especificação da migration local perdida:
  valida autenticação, organização e admin; rejeita ID de outra conexão e
  telefone de outra conexão (global); **não** permite reassociação de telefone
  (comportamento da 0013 removido); valida `p_account_type IS NULL`
  explicitamente, além dos valores permitidos.
- `0015` de produção (persistência outbound) mantida sem alteração funcional.
- Nenhuma migration destrutiva; nenhuma migration foi executada em produção.

## 4. Testes executados e resultados reais

### Projeto principal (Next.js)
- **Typecheck** (`tsc --noEmit`): ✅ 0 erros.
- **Testes unitários/integração** (`vitest run`): ✅ 156/156 em 21 arquivos.
- **Build de produção** (`next build`): ✅ compilado, 11 rotas geradas.
- **Lint**: o projeto não possui ESLint/script de lint (o CI oficial roda
  typecheck + testes + build; `next build` pula lint). Registrado como
  limite, não como aprovação.

### Serviço WhatsApp (`whatsapp-service`, node:test)
- **Testes completos**: ✅ 77/77 (inclui config, http-helpers, identity,
  lifecycle, normalize, supabase, helpers, runtime).
- **Isolamento de sessões**: ✅ falha da secundária não altera a principal;
  marcadores gravados só em secundárias; gerenciamento por allowlist.
- **Pareamento**: ✅ código por telefone cadastrado, cooldown/reuso,
  sessão já registrada → 409, telefone divergente → 400, socket único por
  conexão sob chamadas concorrentes.
- **Envio**: ✅ `runtime.send` usa somente o socket da conexão alvo, valida
  payload/sessão, persiste outbound antes do aceite (teste ponta a ponta).
- **Persistência**: ✅ RPC v2 + fallback v1, escopo obrigatório de
  `connectionId`, dedup lógica de contrato.
- **Outbound com `requestId`**: ✅ fromMe persistido como `live`, placeholder
  sem conteúdo descartado, contadores corretos.
- **Desconexão/reconexão**: ✅ desconexão preserva credenciais e trava
  restauração; reconexão limpa marcadores e reabre socket; reset exige
  `confirm` para sessão registrada e conectada (credenciais intactas sem
  confirmação).

### Banco (PostgreSQL local isolado — nunca produção)
Ambiente: PostgreSQL 15 (binários locais), DB `integration_test` descartado e
recriado a cada execução; stubs `auth.uid()`/roles/publicação Realtime
equivalentes ao Supabase. 59/59 asserções passaram:
- **Ordem e aplicação**: ✅ 0001→0022 sem erro.
- **RPCs** (`register_whatsapp_connection`, `ensure_whatsapp_connection`,
  `list_baileys_connections`, `set/get_baileys_*`, `ingest_*` v1/v2,
  `list_conversation_messages`, `mark_conversation_read`,
  `disconnect/enable_whatsapp_connection`): ✅ comportamentos e códigos de erro.
- **Regras novas da 0022**: ✅ rejeita reassociação de telefone, ID de outra
  org, telefone de outra conexão, `p_account_type NULL`, member/anon/sem auth.
- **Regras novas da 0018**: ✅ `ensure_whatsapp_connection` rejeita
  `p_account_type NULL` (`invalid_account_type`, 22023) antes da conversão
  para enum; `list_baileys_connections` devolve o superconjunto dos dois
  contratos (`id == connection_id`, `account_type` válido em cada linha).
- **RLS**: ✅ conversas/mensagens/etiquetas/respostas rápidas isoladas por
  organização; cross-org rejeitado.
- **Grants**: ✅ `anon` sem execução; `authenticated` só nas funções de
  usuário; RPCs de serviço somente `service_role`.
- **Idempotência**: ✅ reexecução de 0018–0022 sem erro; reuso idempotente;
  dedup de mensagens; `mark_read` idempotente.
- **Regressão**: ✅ RPC v1 intacta para rollback; realtime de
  `whatsapp_connections` (0017 de produção) ativo; assinatura final da
  `list_baileys_connections` = superconjunto (novo + legado).

## 5. Segurança e auditoria

- Same-origin + sessão + admin em todas as rotas administrativas do app
  (guard comum); POST de envio mantém as proteções da produção.
- Token Bearer obrigatório no serviço (exceto `/health` agregado, sem dados).
- Isolamento por organização via RLS em todas as tabelas novas.
- Isolamento entre conexões: cada operação endereçada por `connectionId`;
  `getSession` valida UUID, escopo do deployment e modo multi-sessão.
- Sem IDOR: telefone/conexão do envio vêm da conversa autorizada por RLS.
- Logs sem conteúdo de mensagens, telefones, códigos ou credenciais.
- Dependências: nenhuma atualização além das já presentes nas branches
  origem (`@fontsource-variable/inter`, `lucide-react` no app; sem mudanças
  no serviço). `npm audit` não faz parte do CI do projeto; vulnerabilidades
  de produção/dev devem ser verificadas com o audit do usuário antes do merge.

## 6. Riscos restantes

1. **Pareamento real não é testável em CI**: os testes cobrem o comportamento
   do serviço com sockets falsos; o pareamento do `+5547992209877` precisa da
   verificação manual pós-deploy (runbook na seção 7).
2. **Deploy do serviço antes do banco**: a RPC v2 não existirá (404) e o
   adaptador faz fallback para a v1 automaticamente — mensagens não são
   perdidas, mas `source` só fica correto após aplicar `0021`.
3. **`list_baileys_connections` — compatível nos dois sentidos**: a assinatura
   da `0018` é um superconjunto que preserva `id`/`account_type`, então o
   serviço antigo reinicia e restaura normalmente após as migrações; o
   serviço novo antes das migrações lê `connection_id ?? id` e assume
   `auto_connect=true`. Nenhuma ordem de deploy quebra a sessão principal.
4. **Migrations precisam ser aplicadas manualmente** no Supabase (SQL Editor
   ou CLI) na ordem 0018→0022 antes do app ser atualizado.
5. **Lint inexistente**: o projeto não tem ESLint configurado; a qualidade
   está coberta por typecheck/testes, mas configurar ESLint é uma melhoria
   futura recomendada.
6. **Sessões secundárias do layout antigo**: se a produção chegou a parear um
   segundo número com o runtime anterior (feature flag), o diretório irmão
   antigo é adotado automaticamente; recomenda-se conferir `/connections`
   após o deploy para confirmar `registered: true` para cada número.

## 7. Etapas restantes para implantação (nenhuma executada por este agente)

1. **Backup do Supabase** e confirmar acesso ao SQL Editor.
2. **Aplicar migrations no Supabase de produção, nesta ordem**:
   `0018_connection_lifecycle.sql`, `0019_conversation_tags.sql`,
   `0020_quick_replies.sql`, `0021_message_history_and_pagination.sql`,
   `0022_prevent_whatsapp_connection_phone_reassignment.sql`.
   Verificar com as queries do runbook (`whatsapp-service/docs/multi-session-rollout.md`).
3. **Railway — serviço Baileys**: manter `WHATSAPP_CONNECTION_ID`,
   `WHATSAPP_AUTH_DIR`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
   `WHATSAPP_PAIRING_TOKEN`; `WHATSAPP_MULTI_SESSION` omitido (padrão ativo)
   ou `true`; opcional `WHATSAPP_MANAGED_CONNECTION_IDS`. Fazer deploy.
4. **Validar serviço**: `GET /health`, `GET /connections`, status do número
   principal `connected: true` com credenciais na raiz do volume.
5. **Railway — app web**: definir `WHATSAPP_SERVICE_URL`/`WHATSAPP_SERVICE_TOKEN`
   (já existentes) e fazer deploy.
6. **Pareamento do segundo número `+5547992209877`** pela interface (admin):
   Conexões → Conectar WhatsApp → gerar código → inserir no aparelho.
   Confirmar que o número principal permanece conectado durante todo o fluxo.
7. **Plano de teste de produção**:
   - Receber mensagem real em cada número → aparece na conversa, não lidas
     sobe e zera ao abrir; origem `live`.
   - Enviar mensagem pelo painel → confirmação `accepted`, mensagem aparece
     como outbound, sem duplicidade no histórico.
   - Desconectar a conexão secundária → status `disconnected`, número
     principal segue conectado; reconectar → volta sem novo pareamento.
   - Reiniciar o serviço → sessões elegíveis restauram automaticamente;
     `session.disabled` não restaura.
   - Atualização em tempo real sem recarregar a página (Realtime).
8. **Observabilidade pós-deploy**: acompanhar `/health`
   (`ingestionFailed`, `outboundPersistFailures`) e logs do Railway por um
   ciclo de negócio.
