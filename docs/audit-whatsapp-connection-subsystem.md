# Auditoria técnica — Subsistema de conexão WhatsApp (multi-conta)

**Branch:** `arena/c18c7c5f-customer-conversations` (base `feat/multi-whatsapp-accounts-and-conversations-features` @ `27823e3`, PR #13)
**Escopo:** fluxo completo de **novos números** — cadastro, normalização, pareamento, timeout, identidade, persistência/isolamento, reconexão, desconexão, exclusão, cross-org.
**Data:** 2026-12-02
**Resultado:** auditoria funcional + melhoria de normalização + testes obrigatórios. **Nenhuma migration aplicada, sem pareamento real, sem envio de mensagens, sem alteração de variáveis de produção.**

---

## 1. Contexto, branch e estado

- A branch foi rebaseada sobre a head do **PR #13** (`feat/multi-whatsapp-accounts-and-conversations-features`, 66 commits acima de `main`). O commit de auditoria anterior foi rebaseado por cima; PR #13 não toca em nenhum dos arquivos de teste da auditoria anterior, então a rebase foi limpa.
- PRs em aberto:
  - **PR #13** — multi-contas WhatsApp (runtime `multi-session-*`, `connection-service.ts`, rotas `connections/*`, migrations 0017–0026).
  - **PR #34** (`fix/list-connections-active-sellers`, outro agente) — `0027_restore_active_seller_connections.sql`, `src/migrations-contract.test.ts`, `whatsapp-service/docs/multi-session-rollout.md`. **Não tocados** (espaço do outro agente).
  - **PR #6** — `0013_baileys_service_role_authorization.sql` (colisão de prefixo `0013_`).
- Arquitetura agora é de **múltiplas conexões por deployment**: o mesmo serviço Baileys mantém N sessões isoladas em subdiretórios de `WHATSAPP_AUTH_DIR`, com a conexão legada (`WHATSAPP_CONNECTION_ID`) mantendo a raiz do volume.

## 2. Arquitetura resumida (conforme lida na branch multi-conta)

- **Serviço Baileys** (`whatsapp-service/`): `MultiSessionRuntime` orquestra N instâncias de `WhatsAppSession`, cada uma com socket, diretório de auth (`resolveAuthDir`), contadores e fila de reconexão própria. `connect()` compartilha a `connectPromise` para impedir dois sockets simultâneos da mesma conexão. `pairingInFlight` (por telefone) impede dois pareamentos simultâneos.
- **App Next.js**: rota `/api/whatsapp/pairing` resolve a conexão por telefone (`ensure_whatsapp_connection`) ou por ID selecionado (`register_whatsapp_connection`), ambos RPCs `security definer` que derivam org/seller/admin de `auth.uid()`. Depois chama `/connections/<id>/pairing` no serviço. Rotas `/connections/<id>/[action]` (disconnect/reconnect/reset) e `/delete` gerenciam o ciclo de vida.
- **Banco = fonte de verdade**: `whatsapp_connections` (org, seller_id, phone, status, auto_connect, disconnected_at) + índice único global de telefone (0026). O runtime mantém estado isolado por conexão; nunca há uma segunda fonte de verdade do estado.
- **Contractos de inventário**: `list_baileys_connections` (0018) é um superconjunto (novo `connection_id`/`auto_connect` + antigo `id`/`account_type`) para rollout sem quebrar o runtime antigo.

## 3. Metodologia

- Leitura completa de: `connection-service.ts`, `admin-guard.ts`, `multi-session-helpers.js`, `multi-session-runtime.js`, `config.js`, `supabase.js`, rotas `pairing`, `connections/[id]/[action]`, `connections/[id]/delete`, `connections/route.ts`, `connections-panel.tsx`, `dashboard-shell.tsx`, `data/connections.ts`, migrations 0012/0013/0018/0022/0023/0026, `.env.example`, `migrations-contract.test.ts`.
- Baselines confirmados **verdes** após `npm install` (deps do service + app estavam ausentes): `whatsapp-service` `node --test` = 109/109; app `npx vitest run` = 206/206.
- Implementação de uma **melhoria comprovada** e testes obrigatórios (seção 6).

## 4. Achados por item de escopo (fluxo de novo número)

| # | Item | Veredito | Evidência / Ação |
|---|------|----------|------------------|
| 1 | Cadastro de novo número pelo painel | ✅ Saudável | Rota `/api/whatsapp/pairing` resolve por telefone (`ensure_whatsapp_connection`) ou reutiliza conexão selecionada (`register_whatsapp_connection`). O registro é idempotente e never reescreve telefone de conexão existente (0022). |
| 2 | Validação e normalização internacional | ⚠️→✅ **Corrigido** | `normalizePhone` (app) permitia 8–9 dígitos, que o RPC (`^\+[1-9][0-9]{7,14}$`) e o serviço (`normalizePairingPhone`: `[1-9]\d{9,14}`) rejeitariam. **Alinhada ao contrato E.164 (10–15 dígitos, sem zero inicial)** — uma única fonte de verdade. Testes adicionados. |
| 3 | Duplicidade global | ✅ Saudável | `phone_already_registered` em qualquer org + índice único global `whatsapp_connections_phone_number_global_uidx` (0026, race-safe). |
| 4 | Associação à org e ao vendedor | ✅ Saudável | RPCs derivam `organization_id`/`seller_id` de `auth.uid()`; vendedor criado com `active=true` e `phone` do número. `connection_id_conflict` bloqueia uso de conexão de outra org. |
| 5 | Geração/solicitação de código de pareamento | ✅ Saudável | Rota endereça `/connections/<id>/pairing`; serviço usa `pairingCodeReusable` (cooldown 45s, TTL 60s) e `requestPairingCode` com timeout 15s. |
| 6 | Timeout / indisponibilidade / simultâneas | ✅ Tratado | `classifyNetworkError` diferencia timeout/DNS/refusa/reset/TLS (issue #27); rota preserva o cadastro e retorna 502 com `unreachable`. `pairingInFlight` + `connectPromise` serializam concorrência na mesma conexão. |
| 7 | Confirmação da identidade do número | ✅ Saudável | `handleOpen` usa `buildIdentityDecision` (`ownerIdentityMatchesPhone`); divergente grava `session.identity-rejected` (apenas em conexões secundárias) e status `error` sem apagar nada. |
| 8 | Persistência e isolamento de credenciais | ✅ Saudável | `resolveAuthDir`: raiz para a conexão legada, `connections/<uuid>` para as demais, com fallback para `<base>.connections/<id>` de runtime anterior. |
| 9 | Atualização de estado no painel (Realtime) | ✅ Saudável | `dashboard-shell` assina `postgres_changes` em `whatsapp_connections` → `router.refresh()`; `getConnectionOverview` junta estado do banco com estado ao vivo do serviço (best-effort). |
| 10 | Reconexão individual e restauração após restart | ✅ Saudável | `reconnect()` limpa marcadores e reabre socket sem apagar credenciais; `init()` usa `decideRestore` (disabled/logout/identity/auto_connect/creds) para restaurar no boot. |
| 11 | Desconexão individual sem afetar outros | ✅ Saudável | `disconnect()` grava `session.disabled`, encerra só o socket da conexão, preserva credenciais/conversas. Teste: reconectar uma conta não encerra a outra. |
| 12 | Exclusão segura do cadastro | ✅ Saudável | Rota `/delete` bloqueia a conexão principal; serviço verifica socket/creds/pareamentos e chama RPC `delete_unpaired_whatsapp_connection` (service_role-only) que recusa se houver conversas/status conectado. Testes adicionados. |
| 13 | Números inativos/removidos/inconsistentes | ✅ Tratado | `auto_connect=false` + `session.disabled` impedem restore; status `error`/`pending` explícitos; exclusão só remove cadastro sem conversas e sem sessão. |
| 14 | Cross-org access protection | ✅ **Corrigido** | Guard `requireAdminRequest` (origem igual + admin); RPCs derivam org de `auth.uid()`. **Gap encontrado e corrigido:** as rotas `reset` e `delete-registration` chamavam o serviço sem verificação de org (diferentemente de disconnect/reconnect, que usam RPC administrativa). Adicionada verificação de pertencimento RLS-scoped (`whatsapp_connections`) antes de acionar o serviço — uma conexão de outra org retorna 404. Testes adicionados. |

### 4.1 Constatações e riscos

- **Normalização estava desalinhada (corrigida):** o app aceitava números que o RPC/serviço rejeitariam, gerando erro opaco no momento do pareamento. Agora o app rejeita precocemente com mensagem clara. **Nenhuma mudança de dado; apenas estreitamento do contrato de entrada.**
- **`shouldResetUnregisteredAuth` em 408:** 408 (`connectionClosed` genérico no Baileys) aciona reset de auth de sessões **não registradas**. Pode atrapalhar pareamento sob blips. Comportamento existente em PR #13; **não alterado** (mudança de assinatura/comportamento do runtime do outro agente). Documentado como risco.
- **Colisão de migration em PR #6** (`0013_` duplicado): mantida como risco a sinalizar ao autor.
- **`WHATSAPP_CONNECTION_ID` vazio bloqueia exclusão:** a rota `/delete` exige o ID configurado para proteger a principal. Em um deployment que não configura o ID, nenhuma exclusão é permitida — behavior conservador, documentado.

## 5. Decisão de entrega

O fluxo de novo número na branch multi-conta está **saudável**. Duas melhorias de produção foram implementadas:

1. **`normalizePhone` alinhado ao contrato E.164** (item 2): elimina uma classe de erros opacos e consolida a normalização em uma única fonte de verdade.
2. **Verificação de pertencimento org em `reset` e `delete-registration`** (item 14): fecha um gap de cross-org em que um admin poderia resetar/excluir a sessão de uma conexão de outra organização. A verificação RLS-scoped garante a mesma proteção que disconnect/reconnect já tinham.

O restante da entrega é **testes obrigatórios** (seção 6) + **documentação operacional** (`docs/operating-new-whatsapp-numbers.md`). **Nenhuma migration aplicada, sem pareamento real, sem envio de mensagens, sem alteração de volumes/credenciais/env de produção.**

## 6. Testes obrigatórios — implementados

| Cenário | Local | Resultado |
|---|---|---|
| Dois+ números na mesma org | `multi-session-runtime.test.js` (restaure 2 contas) | ✅ |
| Números de orgs diferentes (cross-org) | `pairing/route.test.ts`, `[action]/route.test.ts` | ✅ |
| Telefone já existente | `pairing/route.test.ts` (`phone_already_registered`) | ✅ |
| Duas solicitações simultâneas pro mesmo número | `multi-session-runtime.test.js` (`connectPromise` único) | ✅ (pré-existente, reforçado) |
| Pareamento interrompido e retomado | `multi-session-runtime.test.js` (novo) | ✅ |
| Serviço Baileys indisponível | `pairing/route.test.ts` (ECONNREFUSED → 502) | ✅ |
| Timeout na solicitação de código | `connection-service.test.ts`, runtime (issue #27) | ✅ |
| Identidade divergente | `multi-session-runtime.test.js` (marcador + status error) | ✅ |
| Reconexão de apenas uma conta | `multi-session-runtime.test.js` (novo: não afeta a outra) | ✅ |
| Restauração de múltiplas contas após restart | `multi-session-runtime.test.js` (contratos antigo + superconjunto) | ✅ |
| Desconexão de uma sem afetar as demais | `multi-session-runtime.test.js` (pré-existente, reforçado) | ✅ |
| Exclusão e preservação de registros | `[id]/delete/route.test.ts` (novo) + runtime (RPC recusado) | ✅ |
| Usuário sem permissão / outra org | `pairing/route.test.ts`, `[action]/route.test.ts`, `[id]/delete/route.test.ts` | ✅ |
| Normalização internacional (novo) | `connection-service.test.ts` (10–15 dígitos, `+`, zero inicial) | ✅ |

Nenhum teste simula pareamento/WhatsApp real nem envia mensagens.

## 7. Testes executados e resultados

- Baseline (deps instalados): `whatsapp-service` 109/109; app 206/206.
- Após mudanças: `whatsapp-service` **112/112**; app **227/227** (30 arquivos); `tsc --noEmit` limpo; `npm run build` OK.

## 8. Riscos ainda existentes

- Reset automático em 408 para sessões não registradas (risco 4.1) — mitigável no PR #13; não alterado.
- Colisão de migration `0013_` no PR #6 — a resolver pelo autor.
- `WHATSAPP_CONNECTION_ID` vazio bloqueia exclusões (conservador).
- Dependência do runtime multi-conta (PR #13) para o fluxo completo em produção.

## 9. Dependência do PR #13

- **Sim.** O fluxo multi-conta depende integralmente da branch `feat/multi-whatsapp-accounts-and-conversations-features` (PR #13). Este trabalho foi feito **sobre essa branch** e só faz sentido com ela mesclada.
- PR #34 (outro agente) resolve bloqueios de restauração de vendedores ativos; **não tocado**.
- PR #6 é independente (autorização service_role).

## 10. O que exige intervenção manual / autorização para produção

- Aplicação das migrations de PR #13 (0017–0026) e de PR #34 (0027) — **apenas após revisão**, nunca automática em produção.
- Configurar `WHATSAPP_CONNECTION_ID`, `WHATSAPP_SERVICE_URL`, `WHATSAPP_SERVICE_TOKEN`, `WHATSAPP_MULTI_SESSION` e `WHATSAPP_MANAGED_CONNECTION_IDS` no deployment.
- Pareamento real de números, envio de mensagens, exclusão de cadastros e qualquer escrita em volumes/credenciais — **não realizados** e **não autorizados** aqui.
- Revisão e merge do PR #13 (e PR #34) antes de habilitar novos números em produção.


---

## 8. Continuação — hardening de gerenciamento (2026-12-04)

Esta seção complementa o diagnóstico histórico de 2026-12-02; não altera
retroativamente os resultados daquela auditoria.

- **Retry de exclusão:** identificado que uma segunda chamada enquanto a
  purga ainda está ativa recebia \`purge_in_progress\`. O runtime agora associa
  a execução em andamento ao UUID/telefone e compartilha a mesma Promise com
  retries compatíveis; telefone divergente continua recusado.
- **Nome visual:** criada a migration aditiva \`0043\`, RPC tenant-scoped,
  endpoint de rename, diálogo para novas conexões e ação de renomear no
  inventário. Nome é metadado visual, não identidade.
- **Dropdowns:** Popover/Select/DropdownMenu passam a usar portal e
  posicionamento fixed para escapar de ancestrais com overflow e respeitar a
  viewport.
- **Navegação:** diálogos integram o histórico nativo; a saída do dashboard
  pede confirmação e só encerra a sessão após ação explícita.
- **Clipboard:** os diálogos de purga de conexão e exclusão da organização
  copiam o identificador exato com fallback.
- **Migrations:** produção registra ambas as migrations locais com prefixo
  \`0040\` em versões timestampadas diferentes; 0042 está aplicada e 0043
  permanece pendente de staging. Não renumerar o histórico.

### Limites da validação desta continuação

Nenhuma conexão, conta ou organização real de produção foi excluída. A
regressão de retry e os testes de interface/API foram adicionados, mas a
validação final ainda depende de CI verde e integração destrutiva com
PostgreSQL + Storage isolados em staging. O ambiente Supabase consultado
ainda não possuía branch de staging; a criação depende da autorização de
custo apresentada ao responsável pelo projeto.
