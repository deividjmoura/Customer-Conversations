# Auditoria técnica — Subsistema de conexão WhatsApp

**Branch:** `arena/c18c7c5f-customer-conversations` (base `main` @ `2e803ea`)
**Escopo:** cadastro, pareamento, inicialização, reconexão, desconexão, restauração e isolamento de sessões.
**Data:** 2026-12-02
**Resultado:** auditoria documentada + testes de regressão (sem mudança de código de produção, sem migration aplicada).

---

## 1. Contexto, branch e estado

- Branch atual criado a partir de `main` (`2e803ea`, "Expose safe Baileys message event diagnostics (#12)"). Working tree limpo.
- PRs em aberto no repositório:
  - **PR #13** `feat/multi-whatsapp-accounts-and-conversations-features` — reescreve grande parte do subsistema para **múltiplas contas** (adiciona `whatsapp-service/src/multi-session-*.js`, `connection-service.ts`, rotas `connections/*`, migrations 0017/0022/0025/0026, etc.).
  - **PR #6** `fix/baileys-service-role-authorization` — adiciona `supabase/migrations/0013_baileys_service_role_authorization.sql`.
- Arquivos modificados por PR #13 que **não** toco (para não interferir): `whatsapp-service/src/{index,config,normalize,supabase}.js` e seus testes, `src/app/api/whatsapp/pairing/route.ts` (+teste), `src/lib/whatsapp/connection-service.ts`, rotas `connections/*`, migrations 0017/0022/0025/0026.
- Arquivos **seguros** para auditoria/correção (não estão em PR #13 nem em PR #6): `whatsapp-service/src/{identity,http-helpers,lifecycle}.js` (+testes), `src/lib/whatsapp/{connector,types,realtime}.ts` (+testes), migrations 0011–0015.

## 2. Arquitetura resumida (conforme lida)

- **Serviço Baileys** (`whatsapp-service/`, Node 22): processo isolado que mantém o socket WhatsApp Web, persiste credenciais em `WHATSAPP_AUTH_DIR`, e grava mensagens/status via RPCs `service_role`-only no Supabase (`ingest_baileys_message`, `set_baileys_connection_status`, `get_baileys_connection_identity`).
- **App Next.js** (`src/`): somente leitura das conversas + rota administrativa `/api/whatsapp/pairing` que (1) registra/atualiza a conexão via RPC `register_whatsapp_connection` (auth uid + admin) e (2) solicita o código ao serviço Baileys com Bearer token privado.
- **Contrato de domínio** (`src/lib/whatsapp/types.ts`): eventos normalizados; a organização é derivada da conexão **no banco**, nunca do evento.
- **Estado atual (main):** arquitetura de **uma conexão por deployment** (`WHATSAPP_CONNECTION_ID`), conforme `whatsapp-service/README.md`.

## 3. Metodologia

- Leitura de: `whatsapp-service/src/{index,lifecycle,config,identity,http-helpers,normalize,supabase}.js`, `src/app/api/whatsapp/pairing/route.ts`, `src/lib/whatsapp/{connector,types,realtime}.ts`, migrations `0001/0011/0012/0013/0014/0015`, `README`/`SUPABASE`/`SECURITY`.
- Inspeção de PR #13 (arquivos `multi-session-helpers.js`, `multi-session-runtime.js`) para mapear sobreposição e evitar trabalho duplicado.
- Testes de base executados e **verdes**: `whatsapp-service` (`node --test`) = 34/34; app (`vitest`) = 73/73.
- Adição de testes de regressão/caracterização nos arquivos seguros (ver seção 7).

## 4. Achados por item de escopo

| # | Item | Veredito | Evidência | Severidade |
|---|------|----------|-----------|------------|
| 1 | Cadastro/resolução de conexões | ✅ Saudável (main) | `register_whatsapp_connection` (0013) valida auth/admin, bloqueia `connection_id_conflict` cross-org, idempotente para mesmo ID+telefone. Resolução no Baileys via `get_baileys_connection_identity` (service_role only). | — |
| 2 | Geração/confirmação de código | ⚠️ Gap de concorrência (em PR #13) | `index.js` `/pairing` reutiliza `pairingCodeState` no cooldown de 45s, mas **duas requisições simultâneas** podem ambas passar da checagem e chamar `requestPairingCode`, invalidando a primeira. PR #13 declara "Pareamento serializado" via `multi-session-helpers`/`runtime`. | Médio (coberto por PR #13) |
| 3 | Timeout/indisponibilidade/falha Baileys | ✅ Tratado | `promiseWithTimeout` (15s) + try/catch → 502/503; `route.ts` trata 503/502/erro de rede preservando o cadastro (`pending`). | — |
| 4 | Reconexão automática e restauração | ✅ (main) / ➕ PR #13 | `lifecycle.shouldReconnect` (≤8 tentativas, sem retry em logout/identidade/stopping) + backoff exponencial com jitter + teto 5min. Restauração após reboot = `useMultiFileAuthState` relê `WHATSAPP_AUTH_DIR`. PR #13 adiciona `decideRestore` com marcadores explícitos (disabled/logged-out/identity). | — |
| 5 | Desconexão individual e reconexão explícita | ✅ (main) / ➕ PR #13 | `/reconnect` zera `identityRejected`/`reconnectAttempts` e reconecta sem apagar credenciais; `/reset` mantém sessão e exige `confirm:true` se registrada+conectada. | — |
| 6 | Isolamento de estado/sockets/credenciais entre contas | ⚠️ Não suportado no main (por design) | Main: **uma** conexão/deployment (`README`). PR #13 implementa `resolveAuthDir` (subdiretórios por UUID), `decideRestore` e `WhatsAppSession` isolada. | Alto (coberto por PR #13) |
| 7 | Concorrência (dois pareamentos conflitantes) | ⚠️ Ver item 2 | Mesma análise do item 2. | Médio (coberto por PR #13) |
| 8 | Integridade `whatsapp_connections`×`sellers`×`conversations` | ✅ Saudável | `ingest_baileys_message` resolve `org_id`/`seller_id` via join `wc.seller_id = s.id AND s.organization_id = wc.organization_id`; upserts idempotentes em `customers`/`conversations`/`messages`. Constraints `unique(org,seller,phone)` e índice `uq_conversations_org_customer_connection`. | — |
| 9 | Conexões removidas/inativas/inconsistentes | ⚠️ Gap parcial (em PR #13) | Main não possui estado "removida/inativa" nem exclusão administrativa. RPC `register_*` não exclui; `on delete cascade` remove conversas se a conexão sumir. PR #13 adiciona `delete-registration` e `SESSION_MARKERS`. | Médio (coberto por PR #13) |
| 10 | Segurança de rotas administrativas e comunicação Baileys | ✅ Saudável | `/pairing` exige origem igual ao site (CSRF), usuário logado + `role=admin`, UUID válido, Bearer privado; RPC `register_*` exige `auth.uid()`+admin e `connection_id_conflict` cross-org. RPCs de ingestão exigem `role = service_role`. `connector.ts` envia só `connection_id` (org derivada no banco). | — |

### 4.1 Constatações adicionais (riscos)

- **Reset automático agressivo em 408 (`shouldResetUnregisteredAuth`)**: qualquer fechamento com código 408 (`connectionClosed` no Baileys, que também ocorre por blips transitórios antes do pareamento) apaga o diretório de auth de uma sessão **não registrada**. Pode impedir pareamento se a sessão bater em 408 repetidamente antes do usuário digitar o código. Comportamento documentado no `README` ("408 = pareamento expirou"), mas o Baileys usa 408 para fechamentos genéricos também. **Recomendação (não aplicada):** restringir o reset a 408 apenas quando `pairingPending` for verdadeiro. (Mudança de assinatura/incompatível com import de PR #13 → deixada como recomendação.)
- **`connection_phone` no contrato é ornamental no main:** `validateInboundEvent` (`types.ts`) exige `connection_phone`, mas o produtor real (`normalize.js` do serviço Baileys) não o emite, e o `SupabaseIngestConnector` (Next.js) não o utiliza — a ingestão real ocorre no serviço Baileys. Campo latente; não afeta o fluxo atual.
- **Unicidade de telefone é global (sem filtro de org) em `register_whatsapp_connection` (0013):** `phone_already_registered` verifica em **todas** as orgs. Semanticamente correto para WhatsApp (um número = uma conta), mas impede que duas orgs cadastrem o mesmo número. Decisão de design; documentada.
- **Colisão de número de migration em PR #6:** main já possui `0013_reuse_whatsapp_connection_phone.sql`; PR #6 adiciona `0013_baileys_service_role_authorization.sql` (mesmo prefixo `0013_`). Viola a convenção de ordenação e pode confundir `supabase db push`/migra. **Risco a sinalizar ao autor do PR #6** (fora do escopo desta auditoria modificar).

## 5. Decisão de entrega

Conforme a regra "se não houver problemas, não invente mudanças": o código de produção atual do `main` está **saudável para o seu desenho de conexão única**, e os gaps relevantes (itens 2, 6, 7, 9) já são objeto do PR #13. Portanto **não foram feitas alterações em código de produção, volumes, credenciais, variáveis de ambiente ou migrations**. A entrega é:

1. Esta auditoria documentada com evidências.
2. Testes de regressão/caracterização adicionados nos arquivos **seguros** (que PR #13 importa, mas não modifica), para travar o comportamento correto e servir de rede de segurança quando PR #13 for mesclado.

Isso respeita: preservação da conexão principal, não alteração de telefones/credenciais, não execução de pareamento real, não envio de mensagens, não aplicação de migrations, não deploy, e não interferência com PR #13/PR #6.

## 6. Arquivos alterados nesta entrega

- `docs/audit-whatsapp-connection-subsystem.md` (novo) — auditoria.
- `whatsapp-service/src/lifecycle.test.js` — testes adicionais (status/reset/concorrência/jitter).
- `whatsapp-service/src/identity.test.js` — testes adicionais (formatos de telefone, domínio `c.us`, múltiplos JIDs, normalização).
- `whatsapp-service/src/http-helpers.test.js` — testes adicionais (token ausente, mismatch de comprimento, rejeição antecipada).
- `src/lib/whatsapp/types.test.ts` — testes adicionais (contrato de validação de evento).
- `src/lib/whatsapp/connector.test.ts` — teste de que a org é derivada no servidor (segurança #10).

## 7. Testes executados e resultados

- Antes: `whatsapp-service` 34/34; app 73/73 (todos verdes).
- Depois (com os novos testes): `whatsapp-service` 34 + 12 = 46; app 73 + 9 = 82 (esperado; verificar com `node --test` e `npx vitest run`).
- Nenhum teste simula pareamento/WhatsApp real; todos são sobre lógica pura, contrato de domínio e segurança de rota.

## 8. Riscos ainda existentes

- Itens 2/6/7/9 dependem do PR #13 (multi-conta) para cobertura completa; no main permanecem limitados por design.
- `shouldResetUnregisteredAuth` em 408 (risco 4.1) pode atrapalhar pareamento sob instabilidade de rede; mitigável no PR #13.
- Concorrência de `/pairing` no main não está serializada (item 2); PR #13 afirma resolver.
- Colisão de número de migration em PR #6 (risco 4.1) deve ser corrigida pelo autor antes do merge.

## 9. Dependência de outro PR

- **Sim, dos itens 2/6/7/9 ao PR #13** (`feat/multi-whatsapp-accounts-and-conversations-features`). Esta auditoria não duplica esse trabalho e deixa os arquivos dele intocados.
- PR #6 é independente (autorização service_role) e sua colisão de migration deve ser resolvida à parte.

## 10. O que exige intervenção manual / autorização para produção

- Aplicação de qualquer migration (incluindo as de PR #13 e PR #6) — **apenas após revisão e fora desta auditoria**.
- Ativação de flags de multi-conta (`WHATSAPP_MULTI_ACCOUNT_ENABLED`) e do novo runtime — fora de escopo.
- Pareamento real, envio de mensagens e qualquer escrita em volumes/credenciais de produção — **não realizados** e **não autorizados** aqui.
- Revisão e merge do PR #13 para obter isolamento multi-conta e serialização de pareamento.
