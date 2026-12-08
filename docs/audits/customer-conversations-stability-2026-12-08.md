# Auditoria de estabilidade — Customer Conversations

**Data:** 2026-12-08  
**Base auditada:** `main` em `72c9fd50cb80fd9d617cfeb4d62bf6c3869dc1f7`  
**Branch de correção:** `fix/customer-conversations-stability`  
**Escopo:** leitura do GitHub, logs Railway/Supabase, configuração dos serviços e estado do banco. Nenhuma ação de produção foi executada.

## Resumo executivo

Foram confirmadas três áreas que exigem atenção:

1. **Ingestão/journal:** há eventos de histórico retidos no WAL e mensagens com falha de download de mídia. O diagnóstico atual podia atribuir falsamente `invalid_external_message_id` a um evento que sequer havia sido normalizado. A correção nesta branch separa falha de normalização de ID externo inválido e valida novamente o stanza ID durante replay.
2. **Latência:** os dois serviços Railway estão na região `iad`, enquanto o Supabase está em `sa-east-1`. Isso cria uma ida e volta inter-regional em cada RPC. Nos logs Auth consultados (5.220 requisições do endpoint `/user`), a mediana foi aproximadamente 1,60 s e o p95 aproximadamente 36,3 s; houve outliers muito maiores. A unidade bruta de `duration` é microsegundos (por exemplo, 2.184.372 = 2,18 s). O descompasso regional contribui para latência, mas não explica sozinho todos os outliers.
3. **Realtime:** a implementação existente na `main` mantém canais globais com tratamento de status, reidratação após reconexão/retorno da aba e reconciliação. A proposta da PR #147 muda a entrega para um canal global limitado a `source=live` e canais por conversa para demais atualizações; o helper por conversa não trata status de inscrição nem reconcilia eventos perdidos após reconexão. Essa parte não deve ser adotada sem correção.

## Histórico GitHub e branches

- `main`: SHA `72c9fd50cb80fd9d617cfeb4d62bf6c3869dc1f7`.
- PR #146: aberta, focada no layout responsivo do modal de conexões. CI consultada: sucesso. Não adiciona migrations nem altera o fluxo de conexão.
- PR #147: aberta, contém resposta a mensagens, exclusão local, migrations 0048/0049 e mudanças no Realtime. CI consultada: falhou em dois testes de `inbox-isolation.test.tsx` (pipeline de leitura automática em split pane oculto e deduplicação de notificações/replay). Os outros 722 testes reportados passaram; Docker build, auditoria PostgreSQL 17 multi-tenant e testes Baileys passaram.
- A PR #147 não está integrada à `main`; 0048/0049 não constam no histórico de migrations de produção.
- Não foi feito cherry-pick indiscriminado das branches. A implementação global Realtime da `main` foi preservada.

## Evidências de produção — Railway

Consulta de logs do serviço WhatsApp em 2026-12-08, aproximadamente 11:09–11:13 UTC:

- Foram registrados eventos `WhatsApp persistence deferred; original event retained`, incluindo origens history/unknown e tipos text, image, audio, document e video.
- Os eventos estavam marcados como duráveis, indicando retenção no journal, não descarte silencioso.
- Ocorreram erros `media_download_failed` em histórico, com `mediaKey` presente como buffer de 32 bytes, mas sem código de transporte HTTP ou status identificável no erro encadeado.
- Também foi observado fechamento de sessão com status 500 classificado como `bad_session`, com credenciais marcadas como registradas e identidade presente. A proximidade temporal com as falhas de mídia sugere correlação possível, mas não prova causalidade.
- Nenhuma sessão foi apagada, resetada ou recriada. É necessária observação adicional dos próximos eventos de reconexão para confirmar se o estado bad_session persiste.

### Interpretação de `invalid_external_message_id`

Os registros exibidos como `invalid_external_message_id` tinham `rpcStatus=null`, `sqlstate=null`, `validationCode=rpc_failure`, `origin=unknown`, `chatType=unknown` e `messageType=unknown`. Isso não demonstra que o PostgreSQL/PostgREST rejeitou um ID recebido.

A causa do rótulo enganoso está no helper de diagnóstico: quando o evento normalizado era nulo, `validationReason(event ?? {})` interpretava a ausência de campos como ID externo inválido. O fluxo de replay pode falhar antes de chamar a RPC (por exemplo, aguardando mapeamento LID/identidade). A branch corrige a classificação e valida explicitamente o `key.id` bruto antes de chamar a RPC.

A função SQL `ingest_baileys_message_v3` mantém sua validação de ID (string não vazia, limite de 200 caracteres); nenhuma validação foi removida.

## Mídia e persistência

### Estado agregado no banco de produção (consulta somente leitura)

- Mensagens criadas nas últimas 24h: 339; todas com `source=live`. Não foi encontrado grupo duplicado de `(origin_connection_id, external_message_id)` nesse período.
- Registros de mídia em todo o banco: 3.134 `ready`, 7.101 `failed` e 290 `skipped`.
- Os 7.101 registros `failed` foram criados em aproximadamente 26 minutos durante a sincronização histórica de 04/12 e não possuem `media_storage_path`.
- Distribuição das falhas: 3.788 áudios, 2.825 imagens, 270 vídeos e 218 documentos. Os MIME types são compatíveis com a allowlist e o maior arquivo ficou abaixo de 25 MiB; tamanho e allowlist não explicam o volume principal.
- A tabela não possui `updated_at`; não é possível determinar por SQL a última tentativa de cada falha. Logs recentes mostram novas tentativas com `origin=history`, mas não foi feita correlação por ID privado.
- O código confirma que a RPC persiste a mensagem e os metadados antes do download/upload. Uma falha de mídia não deveria impedir a persistência do texto; o status continua `failed` e não é apresentado como arquivo pronto.

### Causa e correções no código

- A janela 11:13–11:39 UTC registrou 44 linhas de log `media_download_failed` e 57 eventos de persistência adiada, todos com origem histórica; não houve novo `bad_session`. São linhas de log, não contagem de mensagens únicas.
- O erro de mídia original era genérico (`Error`, sem status/código/cause reconhecível). O patch existente `patch-baileys-media-reupload.mjs` trata 404/410 via `output.statusCode` e 403 quando o parâmetro de expiração `oe` da URL falha já expirou, mas não classifica falhas de descriptografia GCM.
- Foi identificado um defeito concreto no caminho LID: a normalização resolvia `remoteJidAlt` (PN), mas o objeto raw original continuava no WAL e era reutilizado no download/reupload. A PR #149 agora persiste o candidato com o PN resolvido no raw criptografado, para que normalização e reupload usem a mesma chave. Foi adicionado teste de regressão com mídia histórica LID e PN mapping simulado; não substitui teste com sessão real.
- A branch adiciona `mediaFailureClass` com categorias seguras (GCM retry, CDN, transporte, HTTP e rejeição do dispositivo), sem registrar texto da exceção, URL, JID, telefone ou bytes da mediaKey.
- O upstream Baileys [#2714](https://github.com/WhiskeySockets/Baileys/issues/2714) descreve `Unsupported state or unable to authenticate data` ao decifrar retry de mídia em conversas LID. O issue foi encerrado por automação stale, não por correção técnica documentada. É uma hipótese compatível, não confirmação da causa em produção.

### Recuperação do journal

- Erros determinísticos de validação/segurança, HTTP 4xx permanentes e falhas transitórias após 100 tentativas automáticas entram em quarentena. O WAL criptografado é preservado; duplicatas não contornam a quarentena.
- O replay operacional usa `POST /journal/requeue`, protegido pelo bearer token interno, limitado a conexão gerenciada e bloqueado durante purga.
- Cada replay é limitado a 25 registros por padrão e no máximo 100 por chamada, com filtro opcional por motivo. Não foi executado replay em produção.
- A recuperação do backlog de 7.101 registros foi separada na [issue #151](https://github.com/deividjmoura/Customer-Conversations/issues/151); nenhum lote será reprocessado sem causa confirmada e aprovação operacional.

## Realtime e banco

- A publicação `supabase_realtime` contém as tabelas `public.conversations` e `public.messages`.
- Logs Realtime consultados mostraram mensagens informativas de tenant sem usuários conectados e encerramento `:shutdown`; não foi encontrado erro de aplicação nesses eventos. Isso é comportamento de inatividade, não prova de queda causada por bugs.
- A `main` atual acompanha `SUBSCRIBED`, `CHANNEL_ERROR`, `TIMED_OUT` e `CLOSED` nos canais globais e executa reidratação controlada após reconexão/rede/retorno da aba. O intervalo de segurança é complementar, não o mecanismo principal de entrega.
- A PR #147 adiciona canais por conversa, mas seu helper `subscribeConversationRealtime` chama `.subscribe()` sem callback de status. Não há reidratação explícita após reconexão nesses canais nem tratamento de DELETE. A mudança pode perder atualizações de mídia/status que ocorram durante a lacuna.
- RLS e políticas devem continuar sendo conferidas no CI; nenhum acesso foi ampliado nesta branch.

## Auth e navegação

- A migration/alteração de auth race da PR #132 já está na `main`: middleware não executa `getUser()` novamente para rotas `/api`, evitando duas rotações concorrentes do refresh token.
- Nos logs Auth, 5.220 requisições `/user` tiveram mediana aproximada de 1,60 s, p95 de 36,3 s e dois erros 5xx no conjunto consultado. É necessário correlacionar com traces do Auth e duração do cliente; não se deve atribuir todos os tempos ao middleware.
- O maior outlier bruto foi uma resposta `504` com aproximadamente 10.529.160 ms (2,92 h); houve também respostas 200 com durações de várias horas. A duração é armazenada em microssegundos no log e foi convertida para milissegundos. Isso merece investigação de Auth/infraestrutura, não um ajuste especulativo no middleware.
- A rota `/dashboard` respondeu 200; `/d` não existe na árvore App Router e não há referência de código encontrada. Foi adicionado um alias de compatibilidade para `/dashboard`; o middleware continua responsável por exigir autenticação.
- Em um acesso, `GET /dashboard` levou aproximadamente 2,78 s; a API de mensagens respondeu em aproximadamente 398 ms e a rota de leitura em 637 ms. Uma amostra de requests de mídia respondeu 200, com duração de aproximadamente 0,8–2,3 s. São amostras pontuais, não percentis.

## Banco e migrations

- Produção registra migration 0047 (`send_read_receipts`, default false).
- 0048 (`message_reply`) e 0049 (`message_local_delete`) estão pendentes; não foram aplicadas.
- **Divergência histórica identificada:** `0034_ingestion_validation_diagnostics.sql` está na ordem do repositório, mas não aparece no histórico de migrations do Supabase. A RPC `ingest_baileys_message_v3` existe e sua definição corresponde à versão mais nova incluída em `0038_connection_scoped_inbox`, que adiciona `origin_connection_id` à persistência. A versão 0034 é anterior e não deve ser aplicada isoladamente agora: ela substituiria a função por uma definição que não grava esse vínculo de origem. Não é necessário reaplicar 0034; a reconciliação segura é manter 0038 como a definição efetiva e registrar/documentar a supersessão da 0034 no histórico do projeto.
- Nenhuma migration foi criada ou aplicada por esta branch.
- A publication inclui `messages` e `conversations`; policies de SELECT e UPDATE consultadas restringem `organization_id` a `private.current_org_id()`. O bucket `whatsapp-media` é privado, tem limite de 25 MiB e MIME allowlist; a policy `whatsapp_media_read_by_organization` limita a leitura ao escopo da organização. Não foram alterados RLS, policies, triggers, RPCs ou Storage em produção.

## Limitações e próximos passos

- A nova classificação segura de mídia e a propagação LID→PN foram adicionadas à PR #149; a confirmação da causa e a recuperação do backlog dependem de publicação aprovada e monitoramento, acompanhados na [issue #151](https://github.com/deividjmoura/Customer-Conversations/issues/151). Não se deve resetar sessão para testar.
- A lentidão do Auth precisa de investigação específica de traces/latência no Supabase. A mudança de região dos serviços Railway para São Paulo é uma possível otimização operacional, mas exige plano de migração/redeploy e autorização separada.
- **Risco de segurança pendente:** o serviço usa Baileys 7.0.0/libsignal 6.0.0; upstream publicou Baileys 7.0.2 como security release em 04/12, com correções de alta severidade. A atualização foi isolada na [issue #150](https://github.com/deividjmoura/Customer-Conversations/issues/150), pois exige regenerar lockfile com integridade e adaptar os patchers locais. Não foi feita atualização parcial.
- A PR #147 precisa corrigir os dois testes de isolamento e o lifecycle dos canais por conversa antes de ser considerada pronta.
- Não foram feitos testes com envio real, conversas de clientes, sessão real ou alteração de dados.
- PR [#149](https://github.com/deividjmoura/Customer-Conversations/pull/149), SHA validado `8af51fae16e94d9e63d742f5235c4481c2e3f8be`: CI integral SUCCESS — lint, typecheck, build Next.js, 94 arquivos/697 testes web, 356 testes Baileys, Docker build e auditoria PostgreSQL 17 multi-tenant/migrations. Benchmark sintético do dashboard: p95 401 ms em estado saudável e 924 ms com Baileys degradado artificialmente em 2,5 s; render da sidebar p95 ~122 ms. Esses números são do benchmark automatizado, não de produção.
- A aprovação da CI comprova os testes automatizados e o build, mas não comprova o comportamento em produção: não houve deploy, envio real, reconexão real, download real de mídia nem validação de recuperação após perda de rede.
