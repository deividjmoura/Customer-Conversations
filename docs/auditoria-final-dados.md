# Auditoria final de dados — Frente C (banco / RLS / migrations)

> Documento de entrega da **Frente C** do fechamento em três agentes
> (issue #81). Branch da sessão: `arena/da5e2f76-customer-conversations`.
> Escopo: `supabase/**`, `src/migrations-contract.test.ts`, docs SQL e este
> documento. Runtime/API/UI/config/CI são da Frente A/B e **não** foram
> alterados aqui.
>
> Todas as execuções foram feitas em **PostgreSQL descartável**
> (instância efémera local, base `cc_audit`/`cc_reapply`). **Nenhuma SQL foi
> aplicada em produção**; nenhum deploy, segredo, sessão ou mensagem real foi
> tocado. Este documento **não afirma** qual schema está em produção — isso
> exige evidência observacional do operador (ver §8).

---

## 1. Metodologia e ambiente de reprodução

Ambiente descartável reprodutível (o sandbox reinicia; recriar a cada sessão):

```bash
# 1. PostgreSQL descartável (bundle pgserver, sem docker nem postgres de sistema)
python3 -m venv /tmp/pgenv && /tmp/pgenv/bin/pip install pgserver
export PATH=/tmp/pgenv/lib/python3.11/site-packages/pgserver/pginstall/bin:$PATH
initdb -D /tmp/pgtest/data -U user --auth=trust -E UTF8
pg_ctl -D /tmp/pgtest/data -o "-p 55432 -c listen_addresses=127.0.0.1" \
      -l /tmp/pgtest/pg.log start
psql -h 127.0.0.1 -p 55432 -U user -d postgres -c "create database cc_audit"

# 2. Client Node para os auditoria .mjs (pg + vitest; node_modules é git-ignored)
cd /tmp/pgclient && npm init -y && npm install pg vitest tailwindcss autoprefixer postcss
ln -sfn /tmp/pgclient/node_modules /home/user/Customer-Conversations/node_modules
```

Notas de ambiente (já provadas, não repetir tentativas falhas):

- Não há `docker` nem `postgres`/`initdb` no PATH do sistema; o bundle vem do
  PyPI (`pgserver`, PostgreSQL 16.2).
- `pgcrypto` **não** existe no bundle pgserver → remover a linha
  `create extension … pgcrypto` do bootstrap e das migrations antes de aplicar
  (`sed -E 's/^\s*create extension[^;]*pgcrypto[^;]*;//'`).
- As migrations aplicam **uma vez**, em ordem numérica (`-v ON_ERROR_STOP=1`);
  reaplicar sobre函数 já existente dá "cannot change return type".

---

## 2. Resultado da re-aplicação ordenada (gate)

Base `cc_reapply` nova → `bootstrap.sql` + **todas** as migrations de
`supabase/migrations/` em ordem numérica (`0001…0033, 0035…0037`):

| Verificação | Resultado |
| --- | --- |
| `bootstrap.sql` aplicado | exit 0 |
| 35 migrations aplicadas em ordem | **0 falhas** (`ordered-reapply-fail:0`) |
| `ingest_baileys_message_v3` existe | sim |
| `send_outbound_target` / `register_message_outbox` / `sync_baileys_customer_profile` existem | sim |
| corpo de `ingest_baileys_message_v3` contém `v_reason` + `invalid_chat_jid` | **t** (true) |

Conclusão: o conjunto reconciliado aplica-se de forma determinística do zero,
sem dependência de ordem implícita nem de objetos residuais.

---

## 3. Regressão provada e corrigida: reversão do diagnóstico `0034` por `0036`

### 3.1 O problema

`public.ingest_baileys_message_v3` é (re)definida por três migrations com a
**mesma assinatura de 16 parâmetros**:

| Migration | Papel | Corpo |
| --- | --- | --- |
| `0031` | identidade de chat (grupo/lista/individual) | 232 linhas |
| `0034` (main, hotfix de produção) | **diagnóstico** `invalid_message/22023` + `detail.reason` | 148 linhas |
| `0036` (frente C) | resolução de identidade de cliente | 244 linhas |

Como a numeração faz `0036` vencer, e a `0036` recriava a função a partir da
`0031` **sem** o bloco de diagnóstico da `0034`, a produção voltaria ao erro
opaco — exatamente o incidente `invalid_message/22023` que o hotfix `0034`
corrigiu.

### 3.2 Reprodução (antes da correção)

No schema mesclado, payload `direct` inválido:

```
ERROR:  invalid_message
CONTEXT: PL/pgSQL function ... line 35 at RAISE
```

**Sem `DETAIL`** → motivo opaco. A `0034` corretamente emite `detail={"reason":...}`.

### 3.3 Correção (reconciliação cirúrgica na `0036`)

A `0036` foi editada **in place** (regra de reserva de numeração da #81: a
`0034` da main permanece intocada como canónica). Os dois blocos são
disjuntos — validação vs. insert de customer/conversa — logo o merge é limpo:

- **Restaurado da `0034`:** declaração `v_reason text;` + bloco
  `v_reason := case … end` cobrindo `connection_id`, `external_message_id`,
  `direction`, `message_type`, `sent_at` (incl. `not isfinite(p_sent_at)`),
  `source`, `chat_type`, `customer_phone`, `chat_jid` (incl. `status@broadcast`,
  `@s.whatsapp.net`, `@g.us`, `@broadcast`); e o
  `raise exception 'invalid_message' using errcode='22023',
  detail = json_build_object('reason', v_reason)::text`.
- **Preservado da `0036`:** `v_customer_name` (manual-first),
  `left join public.customers`, `sync_baileys_customer_profile`, canonicalização
  `@lid`/E.164, view `conversation_summaries`, publicação Realtime.

### 3.4 Verificação (depois da correção)

Payload `direct` inválido →

```
ERROR:  invalid_message
DETAIL:  {"reason" : "invalid_customer_phone"}
```

Grupo com JID inválido → `DETAIL: {"reason" : "invalid_chat_jid"}`.
Payload válido → ingere normalmente (`message_id` devolvido).

Sonda isolada do contrato de validação (SQL puro, sem runtime da main):
**10/10** — `invalid_chat_jid` + matriz por campo
(`invalid_external_message_id`, `invalid_direction`, `invalid_message_type`,
`invalid_sent_at`, `invalid_source`, `invalid_chat_type`,
`invalid_customer_phone`) + happy path.

---

## 4. Regressão adicionada (contract test)

`src/migrations-contract.test.ts` ganha um bloco
`0036 — preserva o diagnóstico invalid_message/22023 do hotfix 0034`:

- declara `v_reason text;` e monta o motivo com `detail = json_build_object(...)`;
- cobre os 9 motivos de validação do hotfix `0034` + `not isfinite(p_sent_at)`;
- **não** regride ao raise opaco (`raise exception 'invalid_message' using errcode='22023';` ausente);
- mantém a identidade de cliente (`v_customer_name`, `sync_baileys_customer_profile`, `@lid`).

Resultado: **50/50 testes** do contract test verdes (46 anteriores + 4 novos).
A validação **comportamental** (SQLSTATE + `detail.reason` por campo) roda no
banco descartável via `supabase/rls-audit/ingestion-contract-audit.mjs` (da
main) e via sonda isolada (§3.4).

---

## 5. Superfície de segurança auditada (objetos novos da frente C)

Verificado no catálogo PostgreSQL do schema mesclado:

### 5.1 RLS / grants das tabelas `message_outbox`, `ingestion_queue`

| Tabela | RLS | Políticas | Grant p/ `anon` |
| --- | --- | --- | --- |
| `message_outbox` | **ativo** | 0 (fail-closed) | **nenhum** |
| `ingestion_queue` | **ativo** | 0 (fail-closed) | **nenhum** |

`anon` → `ERROR: permission denied for table message_outbox`. As funções de
outbox/queue (`register_message_outbox`, `advance_message_outbox`,
`stage_baileys_ingestion_retry`, `find_outbound_send_echo`) são
`security definer` com `set search_path = ''` e `EXECUTE` apenas para
`service_role` (`anon`/`authenticated` = false).

### 5.2 `send_outbound_target` (0037) — autorização fail-closed

- `security definer` + `set search_path = ''`; `EXECUTE` para `authenticated`
  (é o RPC que a rota BFF chama no contexto do utilizador), negado a `anon`/`public`.
- `auth.uid()` obrigatório; perfil com `role = 'admin'`; conversa validada na
  organização do usuário (`private.current_org_id()`); conexão checa mesma org.
- **JID resolvido da própria linha da conversa** (o navegador nunca escolhe
  conexão nem JID); validação tipada: `direct` exige telefone E.164 derivado do
  `chat_jid`, `group` exige `^[0-9-]+@g[.]us$`, `broadcast` exige
  `^[0-9-]+@broadcast$` e rejeita `status@broadcast`.

### 5.3 `sync_baileys_customer_profile` / `ingest_baileys_message_v3`

`security definer` + `search_path=''`; `EXECUTE` restrito a `service_role`
(`anon`/`authenticated` negados). Nome manual do administrador nunca é
sobrescrito (`name_source='manual'` intocável no insert e no sync).

---

## 6. Auditorias executadas no banco descartável

| Auditoria | Resultado |
| --- | --- |
| `rls_audit.mjs` | **71 passed, 0 failed** |
| `group-broadcast-audit.mjs` | **18 passed** |
| `outbox-reliability-audit.mjs` | **45 passed** |
| `send-target-audit.mjs` | **25 passed, 0 failed** |
| sonda de contrato de validação (§3.4) | **10 passed** |
| `migrations-contract.test.ts` (vitest) | **50 passed** |
| `ingestion-contract-audit.mjs` (main) | **não executa nesta branch** — importa `whatsapp-service/src/ingestion-diagnostics.js`, arquivo da runtime da main (área A) ausente aqui. Ver §8. |

As auditorias usam `fixture.mjs` (seed idempotente via `pg`, conexão direta ao
PG descartável) e consomem o JSON via `FIXTURE`. Não dependem de PostgREST nem
das dependências do repo.

---

## 7. Matriz de requisitos → origem → preservação (#69 / #88)

Regra da #81: **não** eliminar o WAL/recibos da #87 em favor do outbox da #88
sem matriz de preservação. Estado verificado:

| Requisito | Origem | Onde vive | Preservado? |
| --- | --- | --- | --- |
| Diagnóstico `invalid_message/22023` + `detail.reason` | #87 (hotfix, `0034`) | `0036` reconciliada (§3) | **Sim** — reabsorvido, com regressão (§4) |
| Identidade de chat `direct/group/broadcast` (`chat_jid`, `chat_type`) | `0031` (#86) | `0031` + `0036` | **Sim** |
| Mídia outbound idempotente (`whatsapp_outbound_media_requests`, `attach_..._v2`, claim/complete/release, órfãos) | #86 (`0032`) | `0032` (idêntico à main) | **Sim** |
| Encaminhamento (`is_forwarded`, `authorize_message_forward`, `mark_..._forwarded`) | #86 (`0033`) | `0033` (idêntico à main) | **Sim** |
| Alvo de envio tipado + autorização (`send_outbound_target`) | #88 (`0037`) | `0037` | **Sim** (coexiste com `send_outbound_message` da `0028`, sem alterá-la) |
| Outbox durável de envio (`message_outbox`, register/claim/advance) | #88 (`0035`) | `0035` | **Sim** (tabela + RPCs; ver §8 sobre o runtime) |
| Fila de ingestão/retry (`ingestion_queue`, stage/finalize/list) | #88 (`0035`) | `0035` | **Sim** (idem) |
| Identidade de cliente (`@lid`, E.164, nome manual-first, `conversation_summaries`) | #88 (`0036`) | `0036` | **Sim** |
| Recibos/WAL de envio da main (`outboundReceipts`, claim/release da `0032`/`0033`) | #87 (runtime) | `whatsapp-service/**` (área A) | **Fora do escopo C** — ver §8 |

**Não há duas autoridades incompatíveis de outbox/WAL dentro do SQL da frente
C:** a `0035` introduz `message_outbox`/`ingestion_queue` como tabelas + RPCs
`service_role`; a `0032`/`0033` (idempotência de mídia/texto) permanecem
intactas. A decisão de qual autoridade o **runtime** usa (outbox da #88 vs.
recibos/WAL da #87) é da Frente A e está pendente na #81 — ver §8.

---

## 8. Bloqueadores e notas para o coordenador

1. **Decisão de runtime pendente (Frente A).** A #88 traz `message_outbox` +
   `ingestion_queue` (SQL da `0035`); a main (#87) usa `IngestionJournal` +
   `outboundReceipts` + persistência síncrona. O SQL da frente C mantém ambos
   os conjuntos de tabelas/RPCs **sem** eliminá-los; a escolha de autoridade de
   envio/ingestão no runtime é da Frente A. **Aguardando a resposta da Frente A
   na #81** antes de qualquer ajuste de contrato SQL↔runtime. Nenhuma migration
   será removida/renumerada sem essa coordenação.

2. **`ingestion-contract-audit.mjs` não executa nesta branch.** Importa
   `whatsapp-service/src/ingestion-diagnostics.js` (área A, presente na main).
   O contrato de validação que ele cobre foi provado aqui por (a) sonda isolada
   §3.4 e (b) regressão estática §4. Quando a branch integrar a runtime da main,
   o audit passa a executar sem alteração.

3. **Estado de produção não afirmado.** `SUPABASE.md` documenta produção como
   "0001, 0002, 0004–0030 aplicadas". Não verifiquei o banco de produção (sem
   acesso/autorização); a correção da `0036` é de migration **não aplicada**
   (0031+), logo não contradiz esse status. A aplicação em produção só ocorre
   pelo fluxo controlado do SQL Editor, na ordem, com aprovação do operador.

4. **`SUPABASE.md` não foi alterado** (área A pode tocar). A correção é da
   `0036`, que não está na tabela de migrations "obrigatórias" do doc; a
   numeração/documentação existentes permanecem corretas. Registro completo
   neste documento.

5. **Ambiente efémero.** O PostgreSQL descartável e o `node_modules` symlink
   vivem em `/tmp` (perdidos no restart do sandbox). A reprodução (§1) está
   descrita para recriação idêntica.

---

## 9. Arquivos entregues (área C)

- `supabase/migrations/0035_message_outbox_and_ingestion_queue.sql`
- `supabase/migrations/0036_customer_identity_resolution.sql` (**reconciliada**)
- `supabase/migrations/0037_outbound_target_authorization.sql`
- `supabase/migrations/0032_*.sql`, `0033_*.sql` (preservados, idênticos à main)
- `supabase/rls-audit/{bootstrap.sql,rls_audit.mjs,ingestion-contract-audit.mjs,outbox-reliability-audit.mjs,send-target-audit.mjs}`
- `src/migrations-contract.test.ts` (regressão 0034→0036)
- `docs/auditoria-final-dados.md` (este documento)

*Gerado pela Frente C. Nenhuma SQL aplicada em produção; nenhum merge/branch
deletado; revisão e merge final pelo coordenador.*