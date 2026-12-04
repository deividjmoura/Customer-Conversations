# Exclusão definitiva de conexão WhatsApp

Este documento descreve a ação **"Excluir permanentemente"** de *Gerenciar conexões*:
o que ela apaga em cada camada, o que ela preserva, quando ela se recusa a
executar e o que ela ainda não cobre.

> A ação é irreversível. Ela não existe para "limpar" uma conexão com
> problema; para isso continuam existindo *Desconectar*, *Resetar sessão* e
> *Excluir conexão* (que só remove cadastros nunca pareados e sem conversas).

## Visão geral do fluxo

```
Painel (admin) ──GET  /api/whatsapp/connections/:id/purge──▶ preflight sob RLS (contagens + bloqueios)
               ──POST /api/whatsapp/connections/:id/purge──▶ rota Next.js (servidor)
                                                             ├─ sessão + papel admin + mesma origem
                                                             ├─ principal = WHATSAPP_CONNECTION_ID do servidor
                                                             ├─ ciência de irreversibilidade + telefone
                                                             ├─ organização e telefone sob RLS (cliente do usuário)
                                                             ├─ serviço WhatsApp alcançável
                                                             └─ cliente administrativo server-only:
                                                                request_whatsapp_connection_purge (service_role)
                                                                → marca "deleting"
                                                             serviço Baileys POST /connections/:id/purge
                                                                ├─ reafirma a principal protegida no banco
                                                                ├─ valida estado no banco
                                                                ├─ trava local + para a sessão
                                                                ├─ drena mídia, journal, receipts
                                                                ├─ apaga credenciais
                                                                ├─ apaga Storage (prefixo exato)
                                                                ├─ purge_whatsapp_connection_data (transação)
                                                                └─ verificação final de todas as camadas
```

### Quem pode marcar uma conexão para exclusão

**Somente o servidor.** A RPC `request_whatsapp_connection_purge` é
executável apenas por `service_role`. Usuários `authenticated` e `anon` não
têm `EXECUTE`: um administrador que chame a RPC diretamente pelo Supabase
(SDK, REST ou SQL) recebe `permission denied` e nada muda. A versão antiga da
RPC, executável por `authenticated`, foi removida da migration.

A rota Next.js é o único caminho e valida, nesta ordem, antes de usar o
cliente administrativo (`src/lib/supabase/admin.ts`, server-only, com
`SUPABASE_SERVICE_ROLE_KEY` sem prefixo `NEXT_PUBLIC_`):

1. mesma origem, sessão autenticada e papel `admin`;
2. conexão principal, lida **só** da configuração do servidor
   (`WHATSAPP_CONNECTION_ID`). Nada que o navegador envie é usado para isso, e
   sem a configuração a rota recusa (falha fechada);
3. ciência explícita de irreversibilidade e telefone completo válido;
4. organização e papel admin **sob RLS**, pelo preflight com o cliente do
   próprio usuário, e telefone igual ao cadastrado;
5. serviço WhatsApp alcançável e responsável pela conexão;
6. só então a RPC é chamada, com o ID da rota, o telefone conferido, o ID do
   usuário da sessão (`p_requested_by`) e a principal do servidor
   (`p_primary_connection_id`).

O banco **revalida tudo** dentro da RPC: o solicitante precisa ser admin da
mesma organização da conexão, o telefone precisa conferir, os bloqueios de
atribuição não podem existir e a conexão não pode ser a principal.

O serviço Baileys, por sua vez, só apaga dados de uma conexão que já tenha a
marca e cujo telefone confira de novo. Sem a marca, todas as RPCs destrutivas
recusam (`connection_not_deleting`).

### Proteção da conexão principal no banco

A principal fica registrada em `private.whatsapp_purge_protected_connections`.
É uma tabela sem nenhum grant: nem `authenticated`, nem `anon`, nem
`service_role` a acessam diretamente. Ela é preenchida por dois caminhos
idempotentes:

- o serviço Baileys, no boot e antes de cada purga, chama
  `protect_whatsapp_primary_connection(WHATSAPP_CONNECTION_ID)`
  (somente `service_role`);
- cada solicitação bem-sucedida registra a principal informada pelo servidor.

Uma conexão registrada:

- não pode receber a marca de exclusão: o trigger da própria tabela
  `whatsapp_connections` recusa com `primary_connection_protected`, por
  qualquer caminho, inclusive SQL privilegiado com autorização interna;
- é recusada pela RPC de solicitação, pelo preflight e por
  `purge_whatsapp_connection_data`;
- é recusada pelo serviço antes de qualquer trava, parada de sessão ou
  remoção (`purge_protected` no estado).

Além disso, a RPC recusa quando a principal informada é igual ao alvo ou não
foi informada (`primary_connection_unconfigured`).

### Liberações internas não forjáveis

A gravação da marca e as escritas da própria purga são liberadas por
autorizações em `private.whatsapp_purge_authorizations`. Elas são vinculadas
ao `txid_current()` da transação e escritas apenas pelas funções `SECURITY
DEFINER` da migration. Variáveis de sessão (`set_config`), que qualquer
cliente consegue definir, não liberam mais nada.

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

A conexão principal é recusada no servidor antes de qualquer consulta ao
banco (`409 primary_connection_protected`). Ela é identificada por
`WHATSAPP_CONNECTION_ID` da configuração do servidor, nunca por dado do
navegador. Se não estiver configurada, a rota também recusa (falha fechada).
Uma principal registrada no banco é recusada mesmo que a configuração do
servidor aponte para outra conexão.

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

| Camada | Garantia |
| --- | --- |
| Navegador | nunca recebe a chave de serviço nem a URL/token do serviço Baileys; a principal e o solicitante nunca vêm do corpo da requisição |
| Rota Next.js | mesma origem, sessão, papel admin, principal pela configuração, confirmação dupla, organização e telefone sob RLS, e só então o cliente administrativo |
| `request_whatsapp_connection_purge` | `service_role` only; revalida admin da mesma organização (`p_requested_by`), telefone, bloqueios e principal; idempotente |
| `get_whatsapp_connection_purge_preflight` | `authenticated`, somente leitura, admin da mesma organização; outra organização ou inexistente responde `connection_not_found`; principal registrada responde `primary_connection_protected` |
| Trigger de `whatsapp_connections` | marca só com autorização transacional interna; nunca em conexão protegida; depois da marca, nenhum `UPDATE` |
| Triggers de dados | `INSERT/UPDATE` em `conversations`, `messages` e nas tabelas de envio da conexão marcada falham com `connection_deleting`, exceto dentro da transação de purga |
| RPCs de envio | `send_outbound_message` / `send_outbound_target` recusam a conexão marcada |
| RPCs do serviço | estado, listagem de mídia, purga e registro da principal são `service_role` only |
| Storage | cada caminho é validado (`isConnectionMediaPath`): primeiro segmento igual ao UUID, sem segmentos vazios, `.` ou `..`; um caminho inválido aborta o lote inteiro |
| Serviço Baileys | recusa a principal configurada e a registrada no banco antes de qualquer alteração |

### Configuração necessária

| Onde | Variável | Uso |
| --- | --- | --- |
| App Next.js (servidor) | `SUPABASE_SERVICE_ROLE_KEY` | cliente administrativo da rota de purga. Sem ela, a rota responde `503 purge_admin_unavailable` e nada é marcado |
| App Next.js (servidor) | `WHATSAPP_CONNECTION_ID` | conexão principal. Sem ela, a exclusão é recusada |
| Serviço Baileys | `WHATSAPP_CONNECTION_ID` | registra a principal como protegida no banco no boot |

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
| `primary_connection_protected` | validação | nada foi travado nem apagado |
| `purge_admin_unavailable` (rota) | — | servidor sem chave de serviço; nada foi marcado |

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
- **Conexão principal**: protegida em todas as camadas, inclusive contra
  chamada direta à RPC (ver "Proteção da conexão principal no banco"). O
  registro de protegidas só cresce; tirar uma conexão desse registro exige
  intervenção manual de banco, de propósito.
- **Uma réplica do serviço**: a trava local é em memória; a trava de banco
  cobre outras instâncias, mas a purga em si assume uma réplica do serviço
  Baileys (o modelo atual de deploy).
- **Downloads de mídia** longos podem fazer a primeira tentativa expirar
  (`purge_media_drain_timeout`); basta repetir.

## Testes

- `whatsapp-service/src/connection-purge.test.js`: runtime real com volume
  temporário. Cobre o caminho feliz com mídia, journal, receipts e
  credenciais; número errado; purga não solicitada; principal configurada e
  principal registrada no banco; histórico sem origem; falhas de Storage,
  banco e sessão; drenagem de mídia; retry idempotente; purgas simultâneas; e
  a outra conexão intacta e funcionando.
- `whatsapp-service/src/multi-session-runtime.test.js`: registro da principal
  no boot, sem derrubar o serviço se falhar.
- `whatsapp-service/src/http-app.test.js` e `supabase.test.js`: contrato
  HTTP, dupla confirmação, mapeamento de erros, escopo do Storage e RPC de
  registro da principal.
- `src/app/api/whatsapp/connections/[id]/purge/route.test.ts`: o cliente do
  usuário nunca chama a RPC de solicitação, e o administrativo só é criado
  depois de todas as validações. Também cobre corpo do navegador ignorado para
  principal/solicitante, não-admin, outra organização, principal configurada e
  registrada, chave de serviço ausente, bloqueios, falhas do serviço e retry.
- `src/lib/supabase/admin.test.ts`: o cliente administrativo exige a chave de
  serviço e não é importado por componentes cliente. A chave nunca é
  `NEXT_PUBLIC_`, e a rota de purga é o único consumidor.
- `src/components/dashboard/connection-purge-dialog.test.tsx`: fluxo de UI.
- `src/migrations-contract.test.ts`: contrato estático da 0039.
- `supabase/rls-audit/connection-purge-audit.mjs`: PostgreSQL descartável
  (CI `rls-audit` e `npm run test:db`), numa transação revertida. Cobre:
  - privilégios (`has_function_privilege`/`has_table_privilege`);
  - admin autenticado chamando a RPC diretamente, para a secundária e para a
    principal, e pela assinatura antiga;
  - escrita direta e com GUC forjada;
  - acesso às tabelas privadas;
  - registro da principal, recusa de marca e purga da principal, inclusive
    com autorização interna;
  - revalidação do solicitante (outra organização, não-admin, inexistente);
  - purga atômica e retry;
  - isolamento da outra conexão, de clientes e da principal.

Nenhum teste toca Supabase real ou dados de produção.


## Diferença entre excluir uma conexão e excluir a organização

A exclusão desta documentação remove **uma conexão não principal** e preserva os demais dados da organização. Ela nunca deve ser usada para contornar a proteção da conexão principal.

Para encerrar definitivamente o uso do serviço, inclusive quando existe apenas um número, o proprietário da organização deve usar **Configurações → Conta e perfil → Excluir organização e todas as contas**. Esse fluxo separado exige digitar o slug e marcar uma segunda confirmação; remove todos os números (inclusive a principal), sessões, conversas, arquivos, dados da organização e usuários de todos os membros. Consulte [Exclusão integral de organização e contas](organization-account-deletion.md).

Referências cruzadas com outra organização bloqueiam a exclusão integral para preservar o isolamento entre tenants. Falhas parciais deixam o processo marcado e retomável; a aplicação só informa conclusão depois da limpeza das sessões, Storage, banco e Supabase Auth.


## Retomada após timeout e idempotência

O timeout da requisição HTTP não é confirmação de que o processo Baileys foi
interrompido. A operação pode continuar no serviço depois que o navegador ou a
rota web deixam de aguardar a resposta.

O runtime mantém uma trava em memória por UUID de conexão apenas para
**coalescer chamadas simultâneas**:

- um retry com o mesmo UUID e o mesmo telefone acompanha a Promise da purga
  já em andamento e recebe o mesmo resultado;
- uma chamada com telefone diferente é recusada;
- a entrada é removida somente pela execução que a criou, evitando que uma
  finalização antiga apague uma trava mais recente;
- o retry não executa uma segunda RPC destrutiva enquanto a primeira purga
  permanece ativa.

A trava em memória não é fonte de verdade nem mecanismo de recuperação após
reinicialização. O estado persistente de solicitação e a trilha de purga no
PostgreSQL continuam sendo a autoridade. Depois de timeout, falha parcial ou
reinicialização do serviço, o administrador pode retomar a operação pela
mesma ação da interface; cada camada deve ser segura para repetição e o
resultado só pode ser declarado completo após a verificação final.

**Regra operacional:** nunca testar a purga em um número real de produção.
Os cenários de serviço online, timeout, indisponibilidade, falha parcial,
retry, repetição idempotente e isolamento de organização devem usar conexões
artificiais em PostgreSQL descartável e Storage local/mocks controlados; não criar staging hospedado nem usar produção.
