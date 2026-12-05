# Fase 7 — Relatório Final de Estabilização, Performance e Integridade

## 1. Sumário Executivo

A plataforma **Customer Conversations** (Next.js 15 App Router + Supabase PostgreSQL/RLS/Realtime + `whatsapp-service` Baileys multi-sessão) passou por auditoria técnica forense e 7 fases incrementais de engenharia de confiabilidade e performance, com foco em compatibilidade; produção e fluxos reais de pareamento ainda não foram validados.

Os 13 achados da Fase 1 (`AUD-001` a `AUD-013`) receberam mudanças e testes de regressão; a eficácia operacional depende de validação em staging.

---

## 2. Métricas Quantitativas Antes × Depois (`npm run bench:dashboard`)

> Metodologia transparente: componentes reais de produção (`src/middleware.ts`, `getDashboardData`, `getConnectionOverview`, `fetchServiceConnections`, `SidebarConversations` em React 19 `renderToString`) sob RTT determinístico cross-region (`iad1 <-> sa-east-1`) e dataset de tenant com 450 conversas e 900 vínculos de tags.

| Cenário / Indicador | Baseline simulado | Pós-otimização simulada | Delta |
|---|---:|---:|---:|
| **`getDashboardData` saudável — P50** | `741.10 ms` | `385.70 ms` | **-48.0%** |
| **`getDashboardData` saudável — P95** | `744.10 ms` | `386.78 ms` | **-48.0%** |
| **`getDashboardData` com Baileys lento (`2500ms`) — P50** | `3,181.28 ms` | `907.98 ms` | **-71.5%** |
| **Tamanho máximo de URI PostgREST (`maxQueryUriChars`)** | `14,508 chars` | `429 chars` | **-97.0%** |
| **Linhas transferidas no boot do inbox (`rowsTransferred`)** | `1,398 rows` | `248 rows` | **-82.3%** |
| **`middleware` (`/api/*` + página legal pública) — P50** | `241.23 ms` (2 Auth RTTs) | `0.14 ms` (0 Auth RTTs) | **-99.9%** |
| **SSR CPU `SidebarConversations` (`renderToString`, 450 itens) — P50** | `86.43 ms` | `14.11 ms` | **-83.7%** |
| **SSR CPU `SidebarConversations` — P95** | `106.02 ms` | `19.00 ms` | **-82.1%** |
| **HTML serializado da lista lateral** | `1,343,655 B` (~1.34 MB) | `182,371 B` (~182 KB) | **-86.4%** |

---

## 3. Matriz de Fechamento da Auditoria (`AUD-001` a `AUD-013`)

| ID | Problema Original | Solução Implementada | Fase |
|---|---|---|---|
| `AUD-001` | Split-brain `440 connectionReplaced` entre réplicas / rolling deploy | Lease distribuído PostgreSQL (`0046_whatsapp_session_leases.sql`), heartbeat `30s`, fencing automático e cooldown `conflict_paused` | Fase 4 |
| `AUD-002` | Cascata sequencial de RTTs + risco HTTP 414 em `conversation_tag_links` + `latestMessage` não determinístico | Paralelização `Promise.all`, filtro relacional `conversations!inner`, ordenação determinística `(sent_at, id)` e teto `200` conversas + `hasMore` | Fase 2 |
| `AUD-003` | `supabase.auth.getUser()` executado em todo `/api/*` e rotas públicas no `middleware.ts` | Bypass seguro para `/api/*` (autenticados individualmente) e páginas públicas estáticas | Fase 2 |
| `AUD-004` | Renderização DOM integral de centenas de itens em `SidebarConversations` | Paginação progressiva (`80` iniciais + `IntersectionObserver`) sem quebrar busca sobre o conjunto completo | Fase 2 |
| `AUD-005` | Desempacotamento incompleto (`viewOnceV2Extension`, `deviceSentMessage`), mutações (`revoke`, `edit`, `reaction`) ignoradas e ACKs (`delivered`, `read`) ausentes | Normalizadores canônicos, colunas aditivas + RPCs monotônicas em `0045_message_integrity_and_delivery.sql` e listener `messages.update` | Fase 3 |
| `AUD-006` | Vazamento de listeners Baileys, reset prematuro de `reconnectAttempts`, loop `500 badSession` e truncamento de `creds.json` | `disposeSocket()`, janela estável (`60s`), disjuntor `3x 500 -> corrupted`, backup atômico `creds.json.bak` com auto-cura e watchdog de socket zumbi | Fase 4 |
| `AUD-007` | Canais Realtime sem callback de status, sem reidratação pós-queda e polling fixo de `60s` | `createRealtimeResilienceTracker`, reidratação em `SUBSCRIBED`/`online`/`visibilitychange`, polling adaptativo e merge monotônico | Fase 5 |
| `AUD-008` | `flushOnce()` do WAL decifrando todos os `.wal` com AES-256-GCM a cada tick + timeout outbound sem estado `unknown` | Índice de metadados em memória (`metaIndex`) no `IngestionJournal` + estado explícito `unknown` reconciliado por eco `fromMe` | Fase 3 |
| `AUD-009` | Falta de utilitários padronizados de assinatura HMAC constante e rate limiting de disparo | `verifyHmacSignature` / `constantTimeTokenEquals` (`timingSafeEqual`) + `createSlidingWindowRateLimiter` LRU | Fase 6 |
| `AUD-010` | Ausência de `/api/health` no Next.js, falta de `/ready` no conector e `x-request-id` não propagado | `GET /api/health`, `GET /ready`, `GET /diagnostics` autenticado, `x-request-id` validado e logger estruturado com redação recursiva de PII | Fase 6 |
| `AUD-011` | `SIGTERM` sem drain HTTP e sobrescrevendo `connection_status = 'disconnected'` em rolling deploys | Drain `server.close()` com timeout de `10s`, flush de `creds.update` e `release_whatsapp_session_lease` limpo | Fase 4 |
| `AUD-012` | Ausência de `Permissions-Policy`, `Cross-Origin-Opener-Policy` e `X-DNS-Prefetch-Control` | Cabeçalhos adicionados em `next.config.mjs` preservando microfone local para notas de voz | Fase 6 |
| `AUD-013` | `POST /api/conversations/[id]/media` restrito a `send_outbound_message` (bloqueando grupos/listas) + double-query em `/scope` | Migração para `send_outbound_target` (individual/grupo/broadcast) e consulta única em `/scope` | Fases 2 & 3 |

---

## 4. Verificação local e auditoria final

- PostgreSQL 17.12 isolado: 44 migrations e 11 suítes, 437 asserções aprovadas, incluindo 10 de lease; não é Supabase hospedado.
- Serviço WhatsApp: 310 testes aprovados, com mocks; arquivo tar local restaura WAL sintético e sua chave para replay, não credenciais de uma conta real.
- Next.js: 94 arquivos e 690 testes aprovados; lint, typecheck, build, changelog e ordem de migrations aprovados.
- Backup completo de banco, PITR, Storage, e reconexão real após restauração **não foram testados**. O ensaio exploratório de restauração do banco falhou por chamar RPC inexistente e foi retirado; não constitui prova de DR.

### Achados adicionais

| ID | Correção | Limite |
|---|---|---|
| AUDIT-FINAL-01 | fallback de token do health web alinhado ao `WHATSAPP_SERVICE_TOKEN` | depende da configuração real |
| AUDIT-FINAL-02 | rate limit por usuário nos envios e HMAC no webhook desativado | limite em memória por processo; webhook continua desativado |
| AUDIT-FINAL-03 | mídia revogada retorna 410, com validação de escopo e caminho | URLs já emitidas permanecem válidas até expirarem |
| AUDIT-FINAL-04 | saúde pública reduzida; métricas autenticadas e limpeza de arquivo temporário de credenciais | sem teste de falha real de disco em produção |
| AUDIT-FINAL-05 | lock timeout, validação de constraints e bloqueio de lease na exclusão da organização | testar duração/bloqueios com volume real em staging |
| AUDIT-FINAL-06 | listas de auditoria PostgreSQL local/CI sincronizadas | restauração completa ainda não comprovada |

## 5. Riscos Residuais e Recomendações Futuras

1. **Co-localização geográfica (Infraestrutura)**: o maior ganho adicional de TTFB (~100–130ms por RTT) virá de alinhar a região da Vercel (`gru1`) com o projeto Supabase (`sa-east-1`), complementar às otimizações de software já aplicadas.
2. **Volume persistente do `whatsapp-service`**: manter sempre **1 réplica ativa por volume** no Railway; o lease PostgreSQL (`0046`) protege contra split-brain durante janelas de sobreposição de deploy, mas diretórios Signal Multi-File em disco local não devem ser compartilhados via NFS sem lock POSIX.
