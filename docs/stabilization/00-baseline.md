# Fase 0 — Linha de Base Técnica e Verificação do Ambiente (`00-baseline.md`)

- **Data/hora da verificação (UTC):** `2026-12-04T20:37:22Z` a `2026-12-04T20:40:54Z`
- **Repositório:** `deividjmoura/Customer-Conversations`
- **Branch de trabalho:** `arena/ba0448fc-customer-conversations` (fixada pela plataforma de execução)
- **Commit base verificado (sem alterações no código):** `af4bc112d9999e2e6031317bea4e5f4d605e998b` (`fix: sync direct contact names from inbound WhatsApp messages`)
- **Estado da árvore Git durante a medição:** limpa (`git status` sem arquivos modificados ou não rastreados)

---

## 1. Classificação Epistemológica e Escopo do Ambiente

- **Fato observado:** A verificação de linha de base foi executada em ambiente Linux isolado (sandbox Debian 12 `bookworm` x86_64) com acesso de leitura autenticado ao GitHub (`gh`) e acesso aos registros públicos de pacotes (`registry.npmjs.org`), sem credenciais de produção configuradas no ambiente local.
- **Fato observado:** Nenhuma operação de escrita, migração, reinício, pareamento, `/reset` ou envio foi executada contra Supabase de produção, Railway de produção ou sessões reais do WhatsApp, respeitando integralmente as restrições de autorização prévia.
- **Fato observado:** O estado operacional de produção (Railway + Supabase `sa-east-1`) citado neste documento provém exclusivamente dos registros verificados no próprio repositório (`docs/railway-operations.md`, `CHANGELOG.md`, `SUPABASE.md`) e do histórico público de CI no GitHub Actions (`run 47397618327` em `main`, concluído com sucesso para o commit `af4bc11`). Itens que dependem de inspeção direta no banco ou painel de produção permanecem classificados como `NÃO TESTADO DIRETAMENTE NESTA SESSÃO`.

---

## 2. Inventário de Versões de Runtime, Frameworks e Dependências Críticas

| Camada / Componente | Versão verificada | Fonte da evidência (`Fato observado`) |
| --- | --- | --- |
| Sistema Operacional (sandbox) | Debian GNU/Linux 12 (`bookworm`, `libsqlite3-0 3.40.1`) | `dpkg -l` em `2026-12-04T20:46Z` |
| Node.js (sandbox / alvo Docker) | `v22.22.3` (engine exigida em `whatsapp-service`: `>=22`) | `node -v`, `whatsapp-service/package.json`, `whatsapp-service/Dockerfile` |
| npm | `10.9.8` | `npm -v` |
| Aplicação Web (`customer-conversations`) | `0.1.5` | `package.json` |
| Next.js | `15.5.29` | `package.json` / `package-lock.json` |
| React / React DOM | `19.0.0` | `package.json` |
| TypeScript | `5.8.2` | `package.json` |
| `@supabase/supabase-js` (web) | `2.120.0` | `package.json` |
| `@supabase/ssr` (web) | `0.12.7` | `package.json` |
| `@supabase/supabase-js` (`whatsapp-service`) | `^2.50.0` (resolvido via `whatsapp-service/package-lock.json`) | `whatsapp-service/package.json` |
| `@whiskeysockets/baileys` | `7.0.0` + 3 patches locais em `postinstall` | `whatsapp-service/package.json` + `whatsapp-service/scripts/patch-*.mjs` |
| `libsignal` (transitiva da Baileys) | `6.0.0` (com patch de redação de logs) | `whatsapp-service/scripts/patch-libsignal-logging.mjs` |
| `pino` | `^9.6.0` | `whatsapp-service/package.json` |
| `pg` (testes de banco/RLS) | `^8.16.3` | `package.json` |
| Vitest / `@playwright/test` | `^4.1.12` / `^1.65.2` | `package.json` |
| PostgreSQL (CI e produção documentada) | PostgreSQL `17` (`postgres:17` no CI; `17.12` documentado em `sa-east-1`) | `.github/workflows/ci.yml`, `docs/railway-operations.md` |

---

## 3. Evidências da Linha de Base Antes de Qualquer Alteração de Código

Todos os comandos abaixo foram executados em `/home/user/Customer-Conversations` sobre o commit `af4bc112d9999e2e6031317bea4e5f4d605e998b` entre `2026-12-04T20:36:50Z` e `2026-12-04T20:40:54Z` UTC.

### 3.1 Instalação determinística de dependências

- **Comando:** `npm ci && npm --prefix whatsapp-service ci`
- **Natureza:** Real (instalação local a partir de `package-lock.json` e aplicação real dos 3 patches `postinstall`).
- **Resultado (`Fato observado`):**
  - Raiz: `added 308 packages, and audited 309 packages`, `0 vulnerabilities`.
  - `whatsapp-service`: `added 75 packages, and audited 76 packages`, `0 vulnerabilities`.
  - Patches aplicados com sucesso:
    - `Applied local Baileys pairing-notification compatibility patch.`
    - `Applied local Baileys expired-media recovery patch.`
    - `patch-libsignal-logging.mjs` concluído sem erros.

### 3.2 Auditoria de dependências, changelog, ordem de migrations, lint e tipagem

- **Comando:**
  ```bash
  npm run audit && npm run check:changelog && node scripts/check-migration-order.mjs && npm run lint && npm run typecheck
  ```
- **Data/hora:** `2026-12-04T20:37:22Z` UTC
- **Saída resumida sanitizada (`Fato observado`):**
  - `npm audit --omit=dev` (raiz e `whatsapp-service`): `found 0 vulnerabilities`
  - `check:changelog`: `Changelog OK: Unreleased includes concrete Added, Changed and Security notes.`
  - `check-migration-order.mjs`: `Migration order OK: 42 migrations listed cleanly.`
  - `next lint`: `✔ No ESLint warnings or errors`
  - `tsc --noEmit`: `exit_code = 0` (0 erros)

### 3.3 Suítes de testes automatizados e build de produção

| Verificação | Comando executado | Componentes reais vs. simulados | Resultado observado (`2026-12-04T20:37Z`–`20:40Z`) |
| --- | --- | --- | --- |
| Testes unitários/componentes/rotas Next.js | `npx vitest run` | Código real de rotas/helpers/componentes React; Supabase e `fetch` simulados por mocks locais em `jsdom`/Node | **PASSOU** — `87 passed (87)` arquivos, `670 passed (670)` testes em `~56.7s` (com avisos não fatais de `act(...)` e `Not implemented: navigation` do `jsdom` no stderr) |
| Testes do serviço WhatsApp/Baileys | `npm --prefix whatsapp-service test` | Runtime, WAL criptografado em disco temp, validação binária de mídia, servidor HTTP real em porta efêmera e código real instalado da Baileys para retry HTTP; socket WhatsApp e RPCs Supabase mockados onde aplicável | **PASSOU** — `299 passed, 0 failed` em `~20.9s` |
| Build de produção Next.js | `npm run build` | Compilação real `next build` (App Router + Middleware + TypeScript) | **PASSOU** — rota `/dashboard` com `144 kB` (`271 kB` First Load JS), Middleware `96.6 kB` |
| Suíte PostgreSQL 17 (`npm run test:db`) no CI | `gh run list --limit 5` (inspeção somente leitura) | Serviço `postgres:17` real no GitHub Actions | **PASSOU no GitHub Actions** (`run 47397618327` em `main` para `af4bc11`); no sandbox local, `psql`/`postgres` nativos não estavam pré-instalados na imagem base (`NÃO TESTADO localmente na Fase 0`, será exercitado com PostgreSQL 17 embarcado nas Fases 6 e 7) |

---

## 4. Inventário Completo de Variáveis de Ambiente (Somente Nomes e Finalidades)

Nenhum valor secreto foi lido ou registrado.

### 4.1 Aplicação Web (`customer-conversations-web` — Next.js)

| Variável | Obrigatória em Prod? | Exposta ao Browser? | Finalidade e Comportamento Atual (`Fato observado`) |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Sim | Sim (`NEXT_PUBLIC_*`) | URL HTTPS do projeto Supabase (Auth, PostgREST, Storage, Realtime e CSP `connect-src`). Sem ela, o app cai em modo `demo` (`src/lib/supabase/config.ts`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sim | Sim (`NEXT_PUBLIC_*`) | Chave pública `anon` sujeita integralmente às políticas RLS. |
| `NEXT_PUBLIC_SITE_URL` | Sim | Sim (`NEXT_PUBLIC_*`) | Origem canônica HTTPS usada em CSRF (`isSameOriginRequest`) e redirecionamento de link mágico (`/auth/callback`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | **Nunca** (server-only) | Usada exclusivamente em `src/lib/supabase/admin.ts` para `consume_auth_rate_limit`, `request_whatsapp_connection_purge` e exclusão integral de organização (`/api/account/delete`). |
| `WHATSAPP_SERVICE_URL` | Sim | **Nunca** | URL base do serviço privado `whatsapp-baileys` (preferencialmente rede interna `.railway.internal`). |
| `WHATSAPP_SERVICE_TOKEN` | Sim | **Nunca** | Segredo Bearer compartilhado entre o backend Next.js e `whatsapp-baileys`. |
| `WHATSAPP_CONNECTION_ID` | Sim (conexão primária) | **Nunca** | UUID da conexão principal protegida contra purga definitiva e fallback legado. |
| `WHATSAPP_MEDIA_MAX_BYTES` | Opcional | **Nunca** | Limite máximo de upload de mídia em bytes (default e teto rígido: `26214400` = 25 MB). |
| `TRUSTED_PROXY_DEPTH` | Recomendada atrás de proxy | **Nunca** | Profundidade de hops confiáveis em `X-Forwarded-For` para extração segura de IP no rate limit de autenticação. |
| `TRUST_CLOUDFLARE_HEADERS` | Opcional | **Nunca** | Habilita leitura de `CF-Connecting-IP` apenas quando tráfego passa exclusivamente pela Cloudflare. |
| `NEXT_PUBLIC_PRIVACY_CONTACT_EMAIL` / `NEXT_PUBLIC_SUPPORT_EMAIL` / `NEXT_PUBLIC_DPO_NAME` / `NEXT_PUBLIC_SUPPLIER_*` | Opcionais | Sim | Metadados institucionais e canal do encarregado (LGPD) nas páginas públicas jurídicas. |
| `ARENA_PREVIEW` | Apenas dev/preview | **Nunca** | Ajusta `frame-ancestors` somente quando `NODE_ENV=development` e `ARENA_PREVIEW=1`. |

### 4.2 Serviço WhatsApp (`whatsapp-baileys` — `whatsapp-service`)

| Variável | Obrigatória em Prod? | Finalidade e Comportamento Atual (`Fato observado`) |
| --- | --- | --- |
| `PORT` | Sim (injetada pela Railway) | Porta TCP onde o servidor HTTP escuta (`default: 3001`). |
| `WHATSAPP_SERVICE_TOKEN` | Sim | Segredo Bearer exigido nas rotas autenticadas do serviço. Se vazio, rotas administrativas retornam `503 Service token is not configured`. |
| `WHATSAPP_CONNECT_ENABLED` | Sim (`true`) | Habilita inicialização real de sockets Baileys (`default: false`). |
| `WHATSAPP_AUTH_DIR` | Sim (`/app/data/baileys-auth`) | Diretório no volume persistente onde ficam `<connectionId>/` (credenciais Signal/Baileys), `_journal/` (`.wal`) e `_outbound/` (`.outbound`). |
| `WHATSAPP_JOURNAL_ENCRYPTION_KEY` | **Deveria ser obrigatória em prod** | Chave de 32 bytes (64 hex ou 44 base64) para AES-256-GCM nos arquivos `.wal`. **Divergência observada:** hoje é opcional no código; se omitida, o WAL grava JSON em texto puro com apenas um `logger.warn`. |
| `WHATSAPP_CONNECTION_ID` | Opcional / Primária | UUID da conexão principal protegida no banco (`protect_whatsapp_primary_connection`) e usada como fallback quando `list_baileys_connections` está vazia. |
| `SUPABASE_URL` | Sim | URL do projeto Supabase para chamadas RPC PostgREST e Storage API. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Chave `service_role` usada exclusivamente servidor-a-servidor nas RPCs `baileys_*` / `ingest_baileys_message_v3` e bucket `whatsapp-media`. |
| `WHATSAPP_HISTORY_DAYS` | Opcional (`30`) | Janela máxima retroativa aceita na sincronização de histórico (`default: 30`, máx. `3650`). |
| `WHATSAPP_MEDIA_MAX_BYTES` | Opcional (`25 MB`) | Teto de bytes para download/upload de mídia (`default: 26214400`, teto rígido `26214400`). |
| `WHATSAPP_PAIRING_TTL_SECONDS` | Opcional (`60`) | Tempo de reutilização em memória de um código de pareamento recém-emitido (`15`–`180`s). |
| `LOG_LEVEL` | Opcional (`info`) | Nível do logger `pino` (`info` por padrão; chaves sensíveis passam por `redact`). |

---

## 5. Topologia Operacional Conhecida (Documentada no Repositório)

Com base nos fatos registrados em `docs/railway-operations.md` (verificado em `2026-12-04`) e `SUPABASE.md`:

- **Railway (`production`):**
  - `customer-conversations-web`: serviço ativo do painel Next.js em `US East (Virginia / iad)`.
  - `whatsapp-baileys`: serviço ativo do conector Baileys (`1` réplica) com volume persistente `whatsapp-auth` montado em `/app/data`.
  - `conversations`: serviço histórico preservado apenas como referência (não deve ser modificado nem receber tráfego novo).
- **Supabase (`production`):**
  - Projeto PostgreSQL `17.12` na região `sa-east-1` (São Paulo, Brasil).
  - Migrations `0001` a `0043` registradas como aplicadas em `2026-12-04`; `0044_contact_name_sync_realtime.sql` adicionada em `main` no commit `af4bc11` (estado de aplicação remota de `0044`: `NÃO TESTADO DIRETAMENTE NESTA SESSÃO`).
- **Implicação arquitetural imediata (`Fato observado`):** Cada round-trip HTTPS sequencial entre `customer-conversations-web` (`iad`, EUA) e Supabase (`sa-east-1`, Brasil) incorre em RTT transcontinental (~110–160 ms), multiplicando o impacto de waterfalls sequenciais no SSR e nas rotas de API.

---

## 6. Proposta Inicial de SLIs e SLOs do Produto

Como não existiam SLOs formais definidos no repositório (`Fato observado`), propomos os seguintes indicadores e objetivos iniciais para guiar a estabilização e o critério de prontidão (janelas móveis de 28 dias, ajustáveis após coleta contínua em produção):

| Domínio | SLI (Indicador de Nível de Serviço) | SLO Inicial Proposto | Justificativa Operacional |
| --- | --- | --- | --- |
| **Disponibilidade HTTP do Painel e APIs** | Proporção de requisições válidas ao Next.js (`/dashboard`, `/api/*`) sem erro `5xx` (excluindo `503` intencional de webhook desativado) | **>= 99,5%** | Operadores dependem do painel aberto durante todo o expediente comercial. |
| **Latência de Carregamento do Dashboard (SSR / API)** | Tempo de resposta server-side de `GET /dashboard` e `GET /api/conversations/:id/messages` | **P50 <= 600 ms · P95 <= 1.800 ms · P99 <= 3.500 ms** (com Supabase em `sa-east-1` e app em `iad`) | Elimina os travamentos históricos de 10–30 s sem exigir migração paga imediata de região. |
| **Integridade e Latência de Ingestão Inbound** | Proporção de mensagens válidas recebidas pelo socket Baileys que são persistidas exatamente uma vez no PostgreSQL (`deduplicated` seguro) em até 5 s (`P95`) | **>= 99,9% sem perda silenciosa** (0 mensagens descartadas sem registro em WAL ou diagnóstico explícito) | Prioridade #2 da missão: nenhuma mensagem de cliente perdida ou duplicada. |
| **Fidelidade de Envio Outbound** | Proporção de solicitações autenticadas de envio que terminam em estado determinístico (`sent` confirmado ou falha explícita, com transição explícita para `resultado_desconhecido` em timeout ambíguo) | **100% de rastreabilidade de estado** e **>= 99,0% de sucesso em conexões ativas** | Operador jamais pode ver falso sucesso nem reenviar às cegas duplicando mensagens ao cliente. |
| **Disponibilidade de Sessões WhatsApp Ativas** | Tempo em que conexões registradas com `auto_connect = true` e credenciais válidas permanecem `connected` (descontadas desconexões iniciadas pelo usuário ou revogação `401` no aparelho) | **>= 98,5%** (reconexão automática em **P95 <= 60 s** após falha transitória) | Conector não oficial (Baileys) está sujeito a reinícios `515` e quedas de rede; recuperação rápida e sem loops protege a conta contra bloqueios. |
| **Confiabilidade de Mídia** | Proporção de mídias dentro do limite (<= 25 MB e link CDN não expirado) gravadas com estado `ready` e servidas via URL assinada privada em **P95 <= 10 s** | **>= 98,0%** (100% das falhas permanentes classificadas em estado terminal `failed` sem loop infinito) | Evita bloqueio da fila de mensagens e protege privacidade cross-tenant no Storage. |
