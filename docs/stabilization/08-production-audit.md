# Fase 8 — Auditoria direta da produção (read-only)

**Data da coleta:** 2026-12-05  
**Repositório:** `deividjmoura/Customer-Conversations`  
**Branch de trabalho:** `arena/ba0448fc-customer-conversations`  
**Commit de estabilização observado:** `b44337a9c92e6213ff2b9b4cc29f8e680ddf2002`  
**Base publicada no Railway:** `af4bc112d9999e2e6031317bea4e5f4d605e998b`

## 1. Escopo e segurança da coleta

Esta auditoria consultou diretamente os recursos já existentes de produção no Railway e Supabase. Foram feitas somente leituras de estado, configurações sem valores secretos, métricas, logs, catálogo PostgreSQL, políticas RLS, índices, constraints e estatísticas de consultas.

Não foram executados:
- deploy, merge, migration ou alteração de configuração;
- restart, stop, disconnect, reconnect, pairing ou reset de sessão WhatsApp;
- envio de mensagens, inclusive para números de teste;
- alteração, exclusão ou restauração de dados;
- criação de staging, projeto, serviço, banco ou infraestrutura paralela;
- leitura ou cópia de valores de variáveis secretas.

Nenhum ambiente adicional foi criado. Vercel não faz parte desta auditoria.

## 2. Estado real dos ambientes

### Railway

O projeto existente possui somente o ambiente persistente `production`, com dois serviços:

| Serviço | Estado | Réplicas | Região | Origem |
|---|---|---:|---|---|
| customer-conversations-web | Online | 1/1 | iad | main |
| whatsapp-baileys | Online | 1/1 | iad | main |

O deployment mais recente dos dois serviços foi concluído com sucesso em 2026-12-04. O controle de estado do Railway reportou zero deployments falhos/crashed e zero notificações críticas ou de warning na janela de 24 horas consultada.

O serviço WhatsApp mantém o volume persistente `whatsapp-auth`, de 500 MB, montado em `/app/data`. O serviço web não possui volume.

Não há healthcheck configurado para o serviço web. O serviço WhatsApp usa `/health`, que é uma sonda de liveness; a versão publicada não possui os endpoints `/ready` e `/diagnostics` encontrados na branch de estabilização.

O inventário de backups do volume WhatsApp retornou zero backups e nenhum agendamento diário, semanal ou mensal.

### Supabase

- Estado do projeto: ACTIVE_HEALTHY.
- PostgreSQL: 17.12.
- Região: sa-east-1 (São Paulo).
- Plano da organização: Free.
- Última migration registrada no banco: `0044_contact_name_sync_realtime`.
- Bucket `whatsapp-media`: existente e privado.

### Código publicado versus branch

A produção está publicada a partir de `main`, no commit `af4bc112`. A comparação do GitHub confirmou que a branch `arena/ba0448fc-customer-conversations` está um commit à frente dessa base, no commit consolidado `b44337a9`.

A branch contém, entre outras mudanças, as migrations 0045 e 0046, controle distribuído de leases, reconciliação de mensagens, otimizações do dashboard, health/readiness e hardening. Essas mudanças não estão ativas na produção.

O banco de produção não registra as migrations 0045 e 0046. A tabela `private.whatsapp_session_leases` e as RPCs correspondentes não existem no banco consultado. Não se deve tratar lease distribuído, estados de mensagem novos ou endpoints de diagnóstico da branch como recursos já ativos.

O status de CI do commit b44337a não retornou checks nem workflow runs. Os resultados de testes descritos nos documentos da branch são registros de execução local/isolada; não foram reproduzidos nesta coleta.

## 3. Performance observada

### Railway — requisições HTTP

A amostra consultada contém 501 registros HTTP do serviço web. Dentro dela, 188 requisições foram para `/dashboard`:

| Indicador de /dashboard | Latência |
|---|---:|
| P50 | 10.168 ms |
| P95 | 12.196 ms |
| P99 | 17.831 ms |
| Máxima | 20.421 ms |

A amostra não representa um censo de todo o tráfego; é uma amostra de logs disponibilizada pelo Railway. Mesmo com essa ressalva, os valores indicam latência inadequada para o dashboard.

Métricas Railway das últimas 24 horas:
- Web: memória média aproximada de 0,120 GB, máximo de 0,351 GB.
- WhatsApp: memória média aproximada de 0,213 GB, máximo de 0,304 GB.
- Não foi observado sinal de saturação evidente de memória ou CPU nos dados disponíveis.
- Ambos os serviços estavam com uma réplica ativa.

### Supabase — logs e consultas

Na janela de logs disponível:
- 151.879 respostas Edge com status 200;
- 15 respostas 500;
- 3 respostas 400;
- 1 resposta 520.

Entre as respostas 500, 12 correspondem a chamadas de `set_baileys_connection_status` que retornaram SQLSTATE P0002 (`connection_not_found`); 3 correspondem a consultas de `conversation_summaries` canceladas por timeout (SQLSTATE 57014).

Foram observados 341 registros de falha na consulta separada de `conversation_tag_links` nos logs do serviço web. A branch de estabilização elimina essa consulta separada e inclui os vínculos na consulta de conversas; essa correção é candidata, mas ainda não foi implantada nem validada em produção.

O `pg_stat_statements` está instalado. Suas estatísticas foram reiniciadas em 2026-12-01T17:44:56Z e, portanto, são acumuladas desde essa data, não uma janela exclusiva de 24 horas. Entre as consultas observadas:
- `conversation_summaries`: 2.992 chamadas, média de 76,74 ms e máximo de 7.390 ms;
- `conversation_tag_links`: P95 aproximado de 591 ms, máximo de 4.910 ms;
- `conversations`: P95 aproximado de 550 ms, máximo de 2.405 ms;
- `messages`: P95 aproximado de 693 ms, máximo de 6.331 ms.

O plano Free não inclui endpoint de métricas da plataforma. Portanto, não foi possível comprovar CPU, memória e conexões do PostgreSQL pelo painel de métricas; os dados acima são logs e estatísticas SQL disponíveis.

## 4. Integridade e confiabilidade das mensagens

O banco contém aproximadamente 52.106 mensagens:
- 24.803 inbound;
- 27.303 outbound;
- nenhuma das linhas consultadas está sem `external_message_id`;
- existe constraint UNIQUE em `(conversation_id, external_message_id)`, protegendo contra duplicação do mesmo ID externo dentro da conversa.

**Lacuna relevante:** todas as 52.106 mensagens consultadas apresentam `status IS NULL`, inclusive mensagens criadas nos últimos sete dias. Assim, a persistência dos estados sent/delivered/read/failed não foi comprovada na produção atual.

As tabelas de idempotência de envio existem:
- `whatsapp_outbound_text_requests`: um registro em `sent`, nenhum em `pending`;
- `whatsapp_outbound_media_requests`: nenhum registro na consulta;
- as constraints atuais aceitam somente `pending` e `sent`.

O estado `unknown` para timeout ambíguo ainda não existe na produção. Ele é introduzido pela migration 0045 da branch. Não foram enviados testes para destinatários reais.

## 5. Sessões WhatsApp e persistência

No banco existe uma conexão registrada como `connected`, sem solicitação de exclusão pendente. O serviço WhatsApp está online com uma réplica.

Na amostra de logs do conector foram observados:
- um evento `WhatsApp connection closed` com statusCode 500; não há evidência suficiente nessa amostra para afirmar um loop recorrente;
- aproximadamente 275 registros de falha de download de mídia, principalmente durante sincronização de histórico (`origin=history`), incluindo respostas 404 e erros sem classificação;
- aproximadamente 224 registros de persistência adiada, com `durable=true` e indicação de que o evento original foi preservado.

A evidência `durable=true` é positiva, mas não comprova que o journal já foi totalmente reprocessado. O endpoint de diagnóstico que permitiria observar a fila pendente não existe na versão publicada e o volume não foi inspecionado por shell.

O código publicado usa WAL criptografado com AES-256-GCM e uma chave local de 32 bytes no arquivo `.key`, dentro do diretório do journal. A chave e os arquivos WAL precisam ser preservados juntos. A branch acrescenta backup atômico `creds.json.bak`, lease distribuído e proteção contra falhas 500 repetidas; essas proteções ainda não estão ativas na produção.

O serviço está em uma réplica, o que reduz o risco imediato de sockets duplicados, mas não substitui fencing distribuído. Nenhuma sessão foi desconectada ou pareada durante a auditoria.

## 6. Backup, Storage, RPO e RTO

A organização Supabase está no plano Free. Conforme a documentação oficial, esse plano não inclui backups automáticos diários nem PITR. Backups de banco também não incluem os objetos armazenados pela Storage API.

A consulta de metadados do bucket privado retornou:
- 2.780 objetos;
- soma dos tamanhos registrados em metadata: 1.041.366.355 bytes (aproximadamente 1,04 GB).

Esse valor é uma soma de metadados, não uma leitura do painel de consumo faturável. Está próximo/acima da franquia de 1 GB indicada para Storage no plano Free; confirmar o consumo real no painel antes de qualquer decisão. Nenhum objeto foi alterado.

O Railway não apresentou backups nem schedules para o volume WhatsApp. A ferramenta de backup manual do volume é um recurso Pro; não foi acionada, pois não foi confirmada elegibilidade/custo e não há autorização para ampliar plano.

Consequência:
- backup automático do PostgreSQL: não disponível no plano atual;
- PITR: não disponível no plano atual;
- backup independente do Storage: não comprovado;
- backup do volume de credenciais/journals: não encontrado;
- restauração completa: não testada.

**RPO:** indeterminado, pois não existe cópia recuperável verificada nesta auditoria.  
**RTO:** indeterminado, pois não existe ensaio de restauração completa e cronometrada.

A restauração local de WAL sintético descrita na documentação não prova recuperação do banco real, dos objetos Storage ou de credenciais de uma sessão real.

## 7. Segurança e isolamento

- As 18 tabelas do schema public consultadas têm RLS habilitado; nenhuma tabela pública consultada estava sem RLS.
- As tabelas de fila outbound e jobs de exclusão não concedem SELECT/INSERT a anon ou authenticated; o acesso verificado é de service_role.
- O bucket `whatsapp-media` é privado. A política de leitura verifica o vínculo entre a conexão no caminho do objeto e a organização do usuário.
- A emissão de URL assinada é feita após leitura autenticada da mensagem e usa TTL de 900 segundos.
- Foram encontradas 17 funções SECURITY DEFINER executáveis por authenticated e nenhuma executável por anon. As funções consultadas referenciam auth.uid; funções de convite/aceitação e operações administrativas verificam identidade e papel. A revisão manual de todas as 17 funções e testes cross-tenant completos ainda não foram concluídos.
- O endpoint externo de webhook permanece deliberadamente desativado: a rota publicada responde 503 e não aceita payloads externos. HMAC não está ativo porque esse webhook não é utilizado.
- O rate limiter genérico e os helpers HMAC adicionados na branch não estão publicados em main. O rate limit de autenticação existente é separado e usa RPC no banco.
- Nenhum valor secreto foi lido ou registrado.

## 8. Matriz de situação

| Área | Classificação | Evidência / ressalva |
|---|---|---|
| Serviços Railway | APROVADO COM RESSALVAS | Serviços online, uma réplica cada, sem deployment falho na janela consultada; health/readiness incompletos |
| Supabase | APROVADO COM RESSALVAS | ACTIVE_HEALTHY; plano Free limita backups, métricas e retenção de logs |
| Backup e recuperação | REPROVADO | Sem backups Supabase automáticos/PITR, sem snapshots Railway encontrados e sem restauração completa validada |
| Idempotência inbound | APROVADO COM RESSALVAS | UNIQUE por conversa/ID externo e nenhum ID externo ausente; testes de caos em produção não realizados |
| Status e reconciliação outbound | REPROVADO | status das mensagens nulo; produção não possui estado unknown |
| Sessões WhatsApp | APROVADO COM RESSALVAS | Uma conexão registrada como connected; leases ausentes; mídia histórica falha; fila pendente não inspecionável |
| Performance do dashboard | REPROVADO | P50 10,17 s e P95 12,20 s na amostra Railway |
| RLS e Storage privado | APROVADO COM RESSALVAS | RLS 18/18 e bucket privado; testes completos cross-tenant ainda pendentes |
| Health checks e observabilidade | REPROVADO | Web sem healthcheck; conector só com liveness /health; sem /ready e /diagnostics na produção |
| Testes ponta a ponta reais | NÃO TESTADO | Nenhuma mensagem real de teste, desconexão, reconexão ou restauração executada |

## 9. Pendências priorizadas

### P0 — Recuperação de desastre
1. Definir procedimento de backup sem ampliar plano: export lógico PostgreSQL e cópia independente dos objetos Storage e do volume WhatsApp, preservando também a chave `.key`.
2. Definir local seguro já disponível para armazenar as cópias e validar integridade sem restaurar sobre produção.
3. Só declarar RPO/RTO depois de comprovar cópia e procedimento de recuperação.

### P1 — Mensagens e dashboard
1. Preparar rollout controlado da migration 0045, após revisão final de compatibilidade, locks e autorização explícita.
2. Validar status e reconciliação com dados sintéticos; ponta a ponta somente com número de teste autorizado.
3. Separar a otimização do dashboard que não depende de migration e submetê-la a revisão/CI antes de qualquer deploy.
4. Investigar a consulta `conversation_summaries` e os 341 erros de `conversation_tag_links`.

### P1 — Sessões WhatsApp
1. Revisar migration 0046 e o lease distribuído; manter uma réplica enquanto ela não estiver aplicada.
2. Investigar as falhas de mídia histórica e comprovar o tamanho/recuperação do journal por diagnóstico autenticado.
3. Não executar desconexão, reconexão ou pareamento em números reais sem autorização.

### P2 — Observabilidade e segurança
1. Adicionar probes de readiness e diagnóstico protegido em rollout separado.
2. Revisar integralmente as 17 funções SECURITY DEFINER e executar testes de isolamento multi-tenant fora dos dados reais.
3. Confirmar consumo real de Storage no painel; não excluir arquivos para reduzir uso.
4. Corrigir documentação antiga que ainda menciona Vercel ou afirma que WAL fica em texto puro sem a variável `WHATSAPP_JOURNAL_ENCRYPTION_KEY`; o código consultado gera e guarda a chave local `.key`.

## 10. Parecer técnico

**PRODUÇÃO PRECISA DE CORREÇÕES.**

Os serviços estão ativos e não há evidência suficiente de indisponibilidade generalizada ou perda confirmada de mensagens. A constraint de idempotência inbound e o journal com retenção durável são sinais positivos.

Entretanto, a latência real do dashboard é inadequada, a persistência de status das mensagens não está comprovada, o estado outbound ambíguo não existe no schema atual e, principalmente, não foi encontrada uma estratégia de backup recuperável para banco, Storage e credenciais WhatsApp.

Nenhuma alteração operacional foi realizada nesta auditoria. Merge, migration e deploy permanecem pendentes de autorização explícita.
