# Fase 2 — Otimização e Medição de Desempenho do Dashboard (`02-performance.md`)

- **Data das medições (UTC):** `2026-12-04T21:04:13Z` (Antes) e `2026-12-04T21:09:00Z` (Depois)
- **Comando reproduzível:** `npm run bench:dashboard` (`node scripts/benchmark-dashboard.mjs`)
- **Garantia de isolamento multi-tenant:** Zero cache compartilhado ou em memória global entre requisições. Todas as consultas continuam executando estritamente sob o cliente Supabase da própria requisição autenticada (`RLS private.current_org_id()`), com verificação explícita de não-vazamento entre `Tenant A` e `Tenant B` dentro do próprio harness.

---

## 1. Metodologia e Fronteira Real vs. Simulada

- **Componentes reais executados no benchmark (`Fato observado`):**
  - `src/middleware.ts`
  - `src/lib/data/conversations.ts` (`getDashboardData`)
  - `src/lib/data/connections.ts` (`getConnectionOverview`)
  - `src/lib/whatsapp/connection-service.ts` (`fetchServiceConnections`)
  - `src/components/dashboard/SidebarConversations.tsx` (renderização SSR real via `React 19 renderToString`)
- **Componentes simulados de forma idêntica Antes vs. Depois:**
  - Latência de rede transcontinental HTTPS entre `customer-conversations-web` (`iad`, EUA) e Supabase (`sa-east-1`, São Paulo): `120 ms` base + jitter determinístico + fator proporcional de serialização de linhas.
  - Latência HTTP interna para `whatsapp-baileys` (`GET /connections`): cenário saudável (`60 ms`) e cenário degradado/sobrecarregado (`2.500 ms`).
- **Dataset sintético representativo de produção:**
  - `Tenant A`: `450` conversas ativas, `24` etiquetas, `900` vínculos `conversation_tag_links`, `20` respostas rápidas, `1` conexão e `1` vendedor.
  - `Tenant B`: `120` conversas ativas (usado para validação concorrente/sequencial de isolamento).

---

## 2. Causas-Raiz Diagnosticadas

1. **Duplicação de `supabase.auth.getUser()` no Middleware (`src/middleware.ts`):** `updateSession(request)` era invocada antes da verificação de `/api/*` e das páginas jurídicas públicas (`/privacidade`, `/termos`, `/bem-vindo`), adicionando ~120–150 ms por chamada de API sem necessidade.
2. **Waterfall sequencial em `getDashboardData` (`src/lib/data/conversations.ts`):** `profiles` → `whatsapp_connections` → `fetchServiceConnections` (timeout de até `3.000 ms`) → `conversations` (sem `LIMIT`) → `conversation_tag_links` rodavam em série.
3. **Estouro potencial de URI (`414 Request-URI Too Large`):** A busca separada `.from("conversation_tag_links").in("conversation_id", ids)` gerava query strings de **14.508 caracteres** para 450 conversas.
4. **Explosão de HTML e CPU na lista lateral (`SidebarConversations.tsx`):** Renderizava todas as 450 conversas de uma só vez no DOM/SSR (**1,34 MB de HTML** apenas para a coluna lateral, bloqueando a thread Node por `86–143 ms` a cada SSR ou `router.refresh()`).
5. **Varredura desnecessária em `/api/conversations/[id]/scope`:** Consultava `conversation_summaries` (que executa `COUNT(*)` em `messages`) apenas para obter nome/telefone/conexão em notificações Realtime.
6. **Rajadas não limitadas em `whatsapp_connections` Realtime:** `dashboard-shell.tsx` chamava `router.refresh()` direto em vez de `scheduleRefresh()` ao receber mudanças em `whatsapp_connections`. *(Nota: a eliminação de `updated_at` espúrio em mensagens deduplicadas na RPC `ingest_baileys_message_v3` é entregue de forma coordenada na migration aditiva da Fase 3.)*

---

## 3. Comparativo Verificado Antes vs. Depois (Mesmo Método e Cenário)

| Métrica / Cenário | Antes (`af4bc11`) | Depois (Fase 2) | Variação Observada |
| --- | --- | --- | --- |
| **`getDashboardData` — Saudável (`iad` ↔ `sa-east-1`)** | P50: `741,10 ms` · P95: `744,10 ms` · P99: `744,10 ms` | **P50: `385,82 ms` · P95: `388,12 ms` · P99: `388,12 ms`** | **-47,9% (P50) / -47,8% (P95)** |
| **`getDashboardData` — `whatsapp-baileys` lento (`2.500 ms`)** | P50: `3.181,28 ms` · P95: `3.183,73 ms` · P99: `3.183,73 ms` | **P50: `907,94 ms` · P95: `909,23 ms` · P99: `909,23 ms`** | **-71,5% (P50 e P95)** |
| **Middleware em `/api/*` + página jurídica pública** | P50: `241,23 ms` · P95: `245,42 ms` (`2` chamadas Auth) | **P50: `0,15 ms` · P95: `3,27 ms` (`0` chamadas Auth)** | **-99,9% (P50)** |
| **CPU Real SSR `SidebarConversations` (450 conversas)** | P50: `86,43 ms` · P95: `106,02 ms` · P99: `143,48 ms` | **P50: `13,93 ms` · P95: `20,03 ms` · P99: `25,74 ms`** | **-83,9% (P50) / -81,1% (P95) / -82,1% (P99)** |
| **Tamanho do HTML SSR (`SidebarConversations`)** | `1.343.655 bytes` (~1,34 MB) | **`182.387 bytes` (~182 KB)** | **-86,4%** |
| **Maior URI PostgREST (`maxQueryUriChars`)** | `14.508` caracteres | **`429` caracteres** | **-97,0%** |
| **Linhas trafegadas por SSR (`rowsTransferred`)** | `1.398` linhas (sem paginação) | **`248` linhas** (página inicial limitada a `200` conversas + relacionamentos embutidos) | **-82,3%** |

---

## 4. Mudanças Implementadas

1. `src/middleware.ts`: bypass imediato antes de `updateSession` para `/api/*`, `/bem-vindo*` e rotas públicas de `isPublicLegalPath`.
2. `src/lib/data/connections.ts` & `src/lib/whatsapp/connection-service.ts`: execução paralela entre query `whatsapp_connections` e probe HTTP `/connections`, com timeout dedicado de `650 ms` no SSR (`3.000 ms` preservado na API administrativa).
3. `src/lib/data/conversations.ts`: paralelização da onda de metadados (`profiles`, `connections`, `sellers`, `conversation_tags`, `quick_replies`, `cookies`), inclusão direta de `conversation_tag_links(tag_id)` no `SELECT` de `conversations`, paginação explícita (`DEFAULT_CONVERSATION_PAGE_SIZE = 200`, máx. `500`) e remoção de telemetria administrativa ao vivo para membros não-admin.
4. `src/components/dashboard/SidebarConversations.tsx`: janela incremental de renderização (`60` conversas iniciais + expansão automática no scroll e botão acessível *"Mostrar mais conversas"*, garantindo sempre a conversa selecionada visível).
5. `src/app/api/conversations/[id]/scope/route.ts`: substituição da view `conversation_summaries` por consulta direta indexada em `conversations` com joins `customers`, `sellers` e `whatsapp_connections`.
6. `src/components/dashboard/dashboard-shell.tsx`: troca de `router.refresh()` direto por `scheduleRefresh()` (throttled) no canal Realtime `whatsapp_connections`.
