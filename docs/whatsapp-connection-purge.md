# Exclusão definitiva de conexão WhatsApp

Este documento descreve a ação **"Excluir permanentemente"** de *Gerenciar conexões*:
o que ela apaga em cada camada, o que ela preserva, quando ela se recusa a
executar e o que ela ainda não cobre.

> A ação é irreversível. Ela não existe para "limpar" uma conexão com
> problema; para isso continuam existindo *Desconectar*, *Resetar sessão* e
> *Excluir conexão* (que só remove cadastros nunca pareados e sem conversas).

## Visão geral do fluxo

```
Painel (admin) ──GET  /api/whatsapp/connections/:id/purge──▶ preflight (contagens + bloqueios)
               ──POST /api/whatsapp/connections/:id/purge──▶ 1. request_whatsapp_connection_purge (marca "deleting")
                                                             2. serviço Baileys POST /connections/:id/purge
                                                                ├─ valida estado no banco
                                                                ├─ trava local + para a sessão
                                                                ├─ drena mídia, journal, receipts
                                                                ├─ apaga credenciais
                                                                ├─ apaga Storage (prefixo exato)
                                                                ├─ purge_whatsapp_connection_data (transação)
                                                                └─ verificação final de todas as camadas
```

São necessárias **duas chaves**:

1. O **admin** autenticado (mesma organização) confirma o telefone completo e
   marca a conexão como *em exclusão* (`deletion_requested_at`). Só a RPC
   `request_whatsapp_connection_purge` consegue gravar essa marca.
2. O **serviço** (service_role) só apaga dados de uma conexão que já tenha a
   marca e cujo telefone confira de novo. Sem a marca, todas as RPCs
   destrutivas recusam (`connection_not_deleting`).

Uma vez marcada, a conexão **nunca volta sozinha**: qualquer `UPDATE` na linha
falha com `connection_deleting`, ela some da restauração no boot e o serviço
recusa reconectar, parear, enviar ou ingerir mensagens dela.

## Interface

*Gerenciar conexões → menu da conexão → Excluir permanentemente.*

1. **Revisão**: mostra telefone e ID da conexão, o que será apagado
   (conversas, mensagens, mídias, credenciais), as contagens do preflight e,
   se houver, os bloqueios com explicação em português.
2. **Confirmação**: exige digitar o telefone completo (o botão só habilita
   quando confere) e marcar a caixa de ciência de irreversibilidade.
3. **Resultado**: sucesso apenas quando o serviço confirma `complete: true`
   com todas as camadas verificadas. Em falha parcial, o diálogo mostra a
   camada que falhou, o estado de cada camada e oferece *Tentar novamente*.

A conexão principal (`WHATSAPP_CONNECTION_ID` / `defaultConnectionId`) é
recusada no servidor antes de qualquer consulta ao banco (`409
primary_connection_protected`). Se a conexão principal não estiver
configurada, a rota também recusa (falha fechada).

Conexões com exclusão pendente aparecem com a etiqueta **"Exclusão pendente"**;
*Excluir conexão* e *Resetar sessão* ficam desabilitados e o menu passa a
oferecer **"Retomar exclusão permanente"**.

## O que é apagado, por camada

| Camada | O que é removido | Escopo | Como é confirmado |
| --- | --- | --- | --- |
| Sessão Baileys | socket encerrado, timers, pareamento em andamento, caches de grupo/histórico, identidade em cache | `connectionId` | sessão removida do mapa; `getSession` passa a lançar `connection_deleting` |
| Operações pendentes | itens da fila de download de mídia da conexão; espera downloads ativos terminarem (`purgeDrainTimeoutMs`, padrão 30 s) | `connectionId` | contador de downloads ativos = 0 |
| Journal de ingestão (WAL) | registros pendentes cujo `payload.connectionId` é a conexão, inclusive `.tmp` legíveis de gravações interrompidas | `connectionId` no registro | recontagem = 0 |
| Receipts de envio | receipts locais (`sending`/`persisted`) da conexão | `connectionId` no registro | recontagem = 0 |
| Credenciais | diretório `connections/<uuid>` e o irmão legado `<authDir>.connections/<uuid>` (chaves Signal, `creds.json`, app-state) | caminho derivado do UUID validado | diretórios inexistentes após remoção |
| Storage | todos os objetos do bucket `whatsapp-media` com prefixo `<uuid>/`, inclusive órfãos sem mensagem | prefixo exato + validação de cada caminho | nova listagem retorna 0 objetos |
| Banco | `messages` → `conversations` → `whatsapp_outbound_text_requests` / `whatsapp_outbound_media_requests` → `whatsapp_connections` | `whatsapp_connection_id` / `connection_id` = UUID | verificação na mesma transação; resíduo ⇒ rollback (`purge_verification_failed`) |
| Memória | caches de perfil de cliente da conexão, métricas, identidade | prefixo `<uuid>:` | conexão entra em `purgedConnections` |

Ordem deliberada: o Storage é limpo **antes** do banco, e o banco recusa
apagar se ainda existir qualquer objeto no prefixo (`storage_not_empty`).
Assim nunca fica arquivo órfão sem a linha que permitiria localizá-lo e
reexecutar a limpeza.

### O que é preservado

- **Clientes** (`customers`), notas de cliente e vendedores nunca são apagados.
  O preflight informa quantos clientes da conexão também conversam por outras
  conexões (`customers_shared_with_other_connections`), apenas como informação.
- **Outras conexões**: conversas, mensagens, mídias, journals, receipts,
  credenciais e sessão ativa ficam intactos (coberto por testes em todas as
  camadas).
- **Cópias encaminhadas** para conversas de outras conexões continuam
  existindo; a referência `forwarded_from_message_id` vira `NULL` (FK
  `ON DELETE SET NULL`). O preflight mostra quantas são.
- **Auditoria**: `whatsapp_connection_purges` guarda somente IDs, datas e
  contagens (sem telefone ou conteúdo), visível apenas para admins da mesma
  organização. Ela sobrevive à remoção e permite retry idempotente.

## Quando a exclusão é bloqueada

A exclusão é recusada **sem apagar nada** (`409 purge_blocked`) quando o
relatório encontra registros cuja pertença à conexão não pode ser provada.
Nenhuma origem é inferida por telefone, chat ou data.

| Bloqueio | Significado | O que fazer |
| --- | --- | --- |
| `unattributed_history` | mensagens nas conversas da conexão com `origin_connection_id IS NULL` (histórico anterior à 0038) | atribuir a origem com evidência (relatório `supabase/rls-audit/history-origin-report.sql`) antes de excluir |
| `foreign_origin_history` | mensagens nas conversas da conexão gravadas com origem de outra conexão | investigar a inconsistência; a exclusão apagaria dados de outra conexão |
| `origin_outside_connection` | mensagens com origem nesta conexão em conversas de outra conexão | idem |
| `cross_tenant_conversations` | conversa da conexão pertencendo a outra organização | corrigir o vínculo de tenant |
| `shared_media_reference` | mensagem de outra conexão apontando para um arquivo no prefixo desta | a exclusão quebraria a mídia da outra conexão |

O bloqueio é verificado na solicitação **e** novamente dentro da transação de
purga (um registro legado que apareça depois da marca também bloqueia).

## Autorização e isolamento

- Rotas Next.js exigem sessão de **admin** (`requireAdminRequest`).
- Preflight e solicitação filtram por `organization_id` do perfil; conexão de
  outra organização responde `connection_not_found` (não revela existência).
- RPCs destrutivas e de estado são `service_role` only; `authenticated` e
  `anon` não têm `EXECUTE`.
- A trava de banco (`guard_whatsapp_connection_not_deleting`) bloqueia
  `INSERT/UPDATE` em `conversations`, `messages` e nas tabelas de envio da
  conexão marcada; `send_outbound_message` / `send_outbound_target` recusam
  com `connection_deleting`. Somente a transação de purga, com a variável de
  sessão `app.whatsapp_purge_connection` igual ao UUID, passa.
- Todo caminho de Storage é validado (`isConnectionMediaPath`): primeiro
  segmento igual ao UUID, sem segmentos vazios, `.` ou `..`. Um caminho
  inválido aborta o lote inteiro antes de chamar o Storage.

## Falhas, resultado e retry

O resultado é sempre explícito:

```json
{ "ok": true, "complete": true, "connectionId": "…", "alreadyDeleted": false,
  "layers": { "session": {"status": "ok"}, "storage": {"status": "ok", "deletedObjects": 3}, "…": {} } }
```

Em falha:

```json
{ "ok": false, "complete": false, "state": "deleting", "retryable": true,
  "code": "purge_storage_failed", "failedLayer": "storage", "layers": { "…": {} } }
```

| Código | Camada | Efeito |
| --- | --- | --- |
| `purge_session_stop_failed` | sessão | nada foi apagado |
| `purge_media_drain_timeout` | operações pendentes | nada foi apagado |
| `purge_journal_failed` / `purge_receipts_failed` / `purge_credentials_failed` | arquivos locais | banco e Storage intactos |
| `purge_storage_failed` | Storage | banco intacto; parte dos arquivos pode ter sido removida |
| `purge_database_failed` | banco | transação revertida; arquivos já removidos |
| `purge_verification_failed` | verificação | algo permaneceu; nada é declarado concluído |
| `purge_unconfirmed` (rota) | — | serviço não confirmou `complete: true` |

Em qualquer falha a conexão **continua marcada e travada**; repetir a ação
(*Tentar novamente* / *Retomar exclusão permanente*) é seguro: cada camada é
idempotente e a RPC final responde `already_deleted` se a conexão já tiver
sido removida. Se o serviço reiniciar no meio, a marca no banco continua
impedindo reconexão, envio e ingestão; os registros locais pendentes ficam no
journal (que só reprocessa com backoff e nunca descarta) até a nova execução.

## Limitações conhecidas

- **Não apaga dados no WhatsApp**: mensagens continuam nos aparelhos e nos
  servidores do WhatsApp. A sessão é encerrada localmente; para desvincular o
  aparelho, remova o dispositivo em *Aparelhos conectados* no celular.
- **Backups e logs**: backups do Supabase (PITR/diários), réplicas e logs de
  plataforma não são reescritos; os dados expiram segundo a política de
  retenção desses serviços.
- **Arquivos temporários sem dono comprovável** (WAL `.tmp` corrompido ou
  ilegível) não são apagados por suposição; são reportados em
  `ingestionJournal.unattributedFiles`.
- **Histórico legado sem `origin_connection_id`** bloqueia a exclusão até ser
  atribuído com evidência.
- **Conexão principal** não pode ser excluída por esta ação. O banco não sabe
  qual conexão é a principal: um admin que chame a RPC de solicitação
  diretamente pode marcá-la, o que trava ingestão/envio dela, mas o serviço
  recusa purgá-la. Reverter a marca exige intervenção manual de banco.
- **Uma réplica do serviço**: a trava local é em memória; a trava de banco
  cobre outras instâncias, mas a purga em si assume uma réplica do serviço
  Baileys (o modelo atual de deploy).
- **Downloads de mídia** longos podem fazer a primeira tentativa expirar
  (`purge_media_drain_timeout`); basta repetir.

## Testes

- `whatsapp-service/src/connection-purge.test.js` — runtime real com volume
  temporário: caminho feliz com mídia/journal/receipts/credenciais, número
  errado, sem solicitação, principal, histórico sem origem, falhas de Storage,
  banco e sessão, drenagem de mídia, retry idempotente, purgas simultâneas,
  e a outra conexão intacta e funcionando.
- `whatsapp-service/src/http-app.test.js` e `supabase.test.js` — contrato
  HTTP, dupla confirmação, mapeamento de erros e escopo do Storage.
- `src/app/api/whatsapp/connections/[id]/purge/route.test.ts` — admin,
  cross-org, principal, confirmação, bloqueios, falhas do serviço e retry.
- `src/components/dashboard/connection-purge-dialog.test.tsx` — fluxo de UI.
- `src/migrations-contract.test.ts` — contrato estático da 0039.
- `supabase/rls-audit/connection-purge-audit.mjs` — PostgreSQL descartável
  (CI `rls-audit` e `npm run test:db`): RLS, cross-org, não-admin, marca,
  travas, Storage não vazio, histórico sem origem, purga atômica, retry e
  isolamento da outra conexão. Roda numa transação revertida.

Nenhum teste toca Supabase real ou dados de produção.
