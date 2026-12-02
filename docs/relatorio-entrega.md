# Relatório de entrega — estabilização de conexões, histórico e UX

Data: 2026-12-02 · Branch: `arena/5419a3a8-customer-conversations` · Commit: `f27c3ec`
Base: `main` @ `2e803ea`

## 1. Resumo

| Frente | Estado |
| --- | --- |
| Pareamento do 2º número (código) | **Implementado e testado em código** |
| Pareamento do 2º número (produção) | **Não confirmado** — exige deploy + migrações + uma tentativa real no WhatsApp |
| Histórico de mensagens | **Implementado e testado** (persistência, dedupe, ordem, paginação, origem live/history) |
| Contador de não lidas | **Implementado e testado** (idempotência no banco, atualização otimista, realtime) |
| Desconectar por número | **Implementado e testado** (sem exclusão, sem restauração automática, reconexão) |
| Etiquetas | **Implementado e testado** (CRUD, vínculo, filtro, RLS) |
| Respostas rápidas com `/` | **Implementado e testado** (unidade; sem teste de navegador) |
| Deploy | **Nenhum deploy executado** |
| Número principal | **Não tocado** — sessão continua na raiz do volume |

Nada nesta entrega foi aplicado em produção. O repositório é a única mudança
efetiva; Railway e Supabase permanecem como estavam.

## 2. Estado do repositório

- Commit único `f27c3ec` sobre `2e803ea` (base = `main` no início do trabalho).
- Branch publicado: `origin/arena/5419a3a8-customer-conversations`.
- **Não houve push para `main`**, porque esta sessão trabalha exclusivamente na
  branch atual. O merge para `main` é um clique:
  <https://github.com/deividjmoura/Customer-Conversations/pull/new/arena/5419a3a8-customer-conversations>
- Nenhuma alteração no projeto de referência `conversations`.

## 3. Requisito 1 — pareamento do segundo número

### Causa raiz encontrada

O cadastro no banco funcionava, mas o pareamento não podia funcionar:

1. O `POST /api/whatsapp/pairing` do app **fixava** o ID em
   `WHATSAPP_CONNECTION_ID` (número principal). O segundo número era registrado
   e o código era pedido para a **sessão do principal**, que já está pareada —
   daí o estado `error`.
2. O serviço mantinha **uma única sessão global** com um único diretório de
   autenticação na raiz do volume.
3. No boot, qualquer conexão podia ser reaberta sem credenciais válidas,
   gerando sockets/QR inúteis e sobrescrevendo o status da conexão legada.

### Correções (a–g)

| Item | Como ficou |
| --- | --- |
| (a) não restaurar secundária sem credenciais | `decideRestore` exige `creds.json` + `registered: true` para secundárias; marcadores `session.disabled`, `session.logged-out` e `session.identity-rejected` bloqueiam a restauração. |
| (b) inicialização explícita | `POST /connections/<id>/pairing` com diretório próprio; cadastro por telefone via `ensure_whatsapp_connection` (reutiliza o registro, inclusive o que está em `error`). |
| (c) sem inicialização dupla | `connect()` single-flight por conexão + `pairingInFlight` por telefone; teste cobre duas requisições simultâneas (um único socket, um único código). |
| (d) falha da secundária não afeta a principal | estado (socket, timers, contadores, status) isolado por sessão; teste de isolamento. |
| (e) reutilização do registro | `203311c6-34d2-49d0-a2f7-b8cd9b22f632` é reutilizado; a RPC nunca reescreve o telefone de outra conexão e preserva o vendedor. |
| (f) erros úteis na UI | `session_already_registered` (409), `phone_mismatch` (400), `connection_disabled` (409), `socket_not_ready` (503), `pairing_request_failed` (502), `connection_not_managed` (409), `service_unreachable` (502), `service_not_configured` (503) + mensagens. |
| (g) retry sem duplicar/apagar | pareamento reutiliza o registro, reaproveita o código por 45 s, limpa marcadores antigos e nunca apaga credenciais; reset só apaga o diretório de auth com `confirm:true`. |

### O que ainda depende de humano

- Aplicar as migrações no Supabase (0016–0019), fazer deploy e executar o
  pareamento real. Só é sucesso quando `/connections/<id>/status` retorna
  `connected: true` **e** a conversa recebe uma mensagem real.
- Se o telefone cadastrado em `203311c6…` estiver diferente de
  `+5547992209877`, o pareamento retorna `phone_mismatch` — cadastro precisa ser
  corrigido (o app agora diz isso explicitamente).

## 4. Requisitos 2 a 6

- **Histórico**: `messages.source` (`live`/`history`), ingestão idempotente por
  `(conversation_id, external_message_id)`, ordem por `sent_at` + `id`,
  paginação por cursor (`limit`, `before`, `beforeId`) com `hasMore`/`nextBefore`.
  Sincronização de histórico **não** incrementa não lidas. Nada é inventado:
  sem evento do WhatsApp, não há linha.
- **Não lidas**: `mark_conversation_read` idempotente, atualização otimista no
  cabeçalho/lista, merge por ID no realtime (sem contagem dupla), mensagens
  enviadas não incrementam.
- **Desconectar**: `auto_connect=false` + `session.disabled`, socket encerrado,
  **nada excluído**; reconectar reabre sem apagar credenciais; reset é separado
  e confirmado; outras conexões não são afetadas.
- **Etiquetas**: tabelas com RLS por organização, vínculo validando organização
  da etiqueta e da conversa, filtro na lista, contagem por etiqueta.
- **Respostas rápidas**: CRUD por organização, gatilho `/` apenas no início de
  palavra, filtro por prefixo, inserção que nunca envia, setas/Enter/Escape,
  bloqueio de `/` em URLs, caminhos, horários e valores monetários.

## 5. Migrações

Novas (aditivas, sem `drop`/`delete` de dados):

| Arquivo | Conteúdo |
| --- | --- |
| `0016_connection_lifecycle.sql` | `auto_connect`, `disconnected_at`, `ensure_whatsapp_connection`, `disconnect_/enable_whatsapp_connection`, `list_baileys_connections`, `mark_conversation_read` |
| `0017_conversation_tags.sql` | `conversation_tags`, `conversation_tag_links`, RLS e grants de escrita escopados |
| `0018_quick_replies.sql` | `quick_replies` + RLS |
| `0019_message_history_and_pagination.sql` | `messages.source`, índice de paginação, `ingest_baileys_message_v2`, `list_conversation_messages` |

Corrigida: `0003_seed_demo.sql` (CTE sem fechamento, casts de enum,
`la.last_at`) e agora com **trava** que aborta se houver dados reais.

**Estado de aplicação: aplicadas apenas no PostgreSQL 16.2 de teste.**
O Supabase de produção **não** foi alterado (sem credenciais nesta sessão).

## 6. Verificação de banco executada

Script `/tmp/verify2.sql` (fora do repositório) rodado contra PostgreSQL 16.2
após aplicar as 19 migrações em ordem:

- `ensure_whatsapp_connection` reutiliza, cria e bloqueia outro admin/organização;
- desconectar/reabilitar não apagam nada e são negados para outra organização;
- ingestão v2: não lidas só em `live`+`inbound`, dedupe exato, outbound sem contador;
- `mark_conversation_read` idempotente e negado cross-org;
- paginação com cursor estável (ordem cronológica, `hasMore`);
- histórico não cria não lidas;
- etiquetas/respostas rápidas: CRUD permitido na própria org, bloqueado cross-org;
- `messages` permanece somente leitura para o cliente;
- RPCs de serviço exigem `service_role` (chamada como superusuário falha com `not_authorized`);
- migrações são **idempotentes** (re-execução completa OK) e a RPC antiga de
  ingestão continua funcionando (rollback).

Resultado: `ALL DATABASE CHECKS PASSED` · 19/19 migrações aplicadas.

## 7. Testes

| Verificação | Resultado |
| --- | --- |
| `npm test` (raiz, vitest) | **128/128** em 18 arquivos |
| `npm test` (`whatsapp-service`, node:test) | **70/70** |
| `npx tsc --noEmit` | sem erros |
| `npm run build` (Next 15.5) | sucesso, todas as rotas compiladas |
| `npm run lint` | **não existe** — o projeto não tem ESLint nem script `lint` |
| `npm audit` | 2 no runtime (ver §8); 6 adicionais só de desenvolvimento |
| Smoke em `next dev` | `/dashboard` 200 com etiquetas; `?limit=0` → 400; pairing sem origem → 403 |

Cobertura nova: pareamento por conexão (sucesso, concorrência, código
reutilizado, sessão já registrada, telefone divergente, marcadores antigos),
ciclo de vida (desconectar/reconectar/reset), restauração (sem credenciais,
auto_connect, logout, identidade divergente), isolamento entre conexões,
ingestão com fallback v1→v2, paginação, não lidas, etiquetas, respostas rápidas,
guarda de origem e de administrador.

**Não testado:** clique a clique no navegador (sem navegador neste ambiente) e
qualquer fluxo contra o Supabase real/Railway.

## 8. Dependências e auditoria

- `@supabase/supabase-js` 2.48.1 → **2.120.0** e `@supabase/ssr` 0.5.2 → **0.12.7**
  para corrigir GHSA-8r88-6cj9-9fh5 (roteamento inseguro em `auth-js`).
- Middleware passou a aplicar os cabeçalhos `Cache-Control`/`Pragma`/`Expires`
  devolvidos por `setAll` (evita cache compartilhado de resposta com sessão).
- Restante em runtime: `postcss` empacotado no Next 15 (correção exige Next 16;
  uso só em build). Em desenvolvimento: `vitest`/`tinypool`/`esbuild`/`vite`.
  Registrado em `SECURITY.md`; reavaliar junto com um upgrade major do Next.

## 9. Railway

- **Nenhum deploy.** Nenhuma variável, volume ou serviço foi alterado.
- Não há credenciais do Railway neste ambiente, portanto **não é possível**
  afirmar o estado atual dos serviços, do domínio ou do volume.
- Roteiro pronto em `whatsapp-service/docs/multi-session-rollout.md`:
  migrações → serviço → app → verificação → rollback.
- `WHATSAPP_CONNECTION_ID` deve **continuar** configurado: é o que mantém a
  sessão do número principal na raiz do volume.

## 10. Número principal (`+5547996162721`)

- Nenhuma migração, script ou deploy tocou no volume, nas credenciais ou no
  registro dessa conexão.
- A conexão legada continua usando a **mesma** raiz de autenticação
  (`resolveAuthDir` devolve a raiz para o ID legado).
- Ela é restaurada mesmo com `creds.json` ilegível (comportamento antigo
  preservado) e **não** recebe o marcador de identidade divergente.
- Falha de uma conexão secundária não altera seu status.
- Recomendação operacional: antes do deploy, conferir que
  `WHATSAPP_CONNECTION_ID` continua igual ao ID do número principal.

## 11. Serviço `conversations` (referência) — recomendação apenas

Não foi acessado, alterado nem excluído. Antes de qualquer exclusão, verificar
tráfego (7–30 dias), domínio/DNS, variáveis, volume, banco e dependências —
checklist em `docs/railway-operations.md`.

**Recomendação:** manter por enquanto; no máximo reduzir para zero instâncias
(scale to zero), preservando volume, domínio e variáveis. Excluir só depois da
verificação, começando por arquivar e observando um período, com snapshot do
volume e do banco.

## 12. Bloqueios dependentes de humano

1. Aplicar `0016`–`0019` no Supabase de produção (SQL Editor, nesta ordem).
2. Deploy do `whatsapp-baileys` mantendo `WHATSAPP_CONNECTION_ID` e o volume.
3. Deploy do `customer-conversations-web`.
4. Gerar o código para `203311c6-34d2-49d0-a2f7-b8cd9b22f632` e digitar no
   aparelho do segundo número.
5. Confirmar mensagem real recebida no segundo número → só então declarar o
   pareamento concluído.
6. Conferir, após o deploy, que o número principal continua conectado.
7. Acesso ao Railway para o inventário e a decisão sobre `conversations`.

## 13. Arquivos alterados (57)

**Aplicação** — `src/app/api/conversations/[id]/messages/route.ts`,
`src/app/api/conversations/[id]/read/route.ts` (+ testes),
`src/app/api/whatsapp/pairing/route.ts` (+ teste),
`src/app/api/whatsapp/connections/route.ts`,
`src/app/api/whatsapp/connections/[id]/[action]/route.ts` (+ teste),
`src/components/dashboard/{dashboard-shell,conversation-list,message-viewer,customer-info-panel,connections-panel,message-composer,quick-reply-manager,tag-manager,tag-chips}.tsx`,
`src/lib/data/{conversations,connections,demo-data}.ts` (+ teste),
`src/lib/{quick-replies,tags,types}.ts` (+ testes),
`src/lib/http/request-guards.ts` (+ teste),
`src/lib/whatsapp/{admin-guard,connection-service}.ts` (+ teste),
`src/lib/supabase/{middleware,server}.ts`.

**Banco** — `supabase/migrations/{0003_seed_demo,0016_connection_lifecycle,0017_conversation_tags,0018_quick_replies,0019_message_history_and_pagination}.sql`.

**Serviço Baileys** — `whatsapp-service/src/{index,config,supabase,multi-session-runtime,multi-session-helpers}.js` (+ 4 suítes),
`whatsapp-service/{README,ENVIRONMENT}.md`, `whatsapp-service/docs/multi-session-rollout.md`.

**Documentação/infra** — `README.md`, `SECURITY.md`, `SUPABASE.md`, `DEPLOY.md`,
`.env.example`, `docs/railway-operations.md`, `package.json`, `package-lock.json`.
