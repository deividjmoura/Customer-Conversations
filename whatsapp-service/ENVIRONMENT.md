# Variáveis do deployment Railway (whatsapp-service)

Cada deployment pode atender **uma ou várias** conexões WhatsApp. Cada conexão tem socket, diretório de autenticação, timers e contadores isolados.

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `WHATSAPP_CONNECT_ENABLED` | Sim | `true` para iniciar o serviço e restaurar sessões elegíveis. |
| `SUPABASE_URL` | Sim | URL HTTPS do projeto Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Segredo privado do serviço. Nunca no navegador nem em variáveis `NEXT_PUBLIC_*`. |
| `WHATSAPP_PAIRING_TOKEN` | Sim | Token aleatório forte, mínimo 32 caracteres. É o mesmo Bearer usado pelo app. |
| `WHATSAPP_CONNECTION_ID` | Recomendada | UUID da **conexão legada**. Mantém a sessão existente na raiz do volume; sem ela, o serviço só gerencia conexões criadas via pareamento e as rotas legadas respondem 400. |
| `WHATSAPP_MULTI_SESSION` | Não | `false` restringe o serviço a `WHATSAPP_CONNECTION_ID`. Padrão: multi-sessão habilitado. |
| `WHATSAPP_MANAGED_CONNECTION_IDS` | Não | Lista de UUIDs separados por vírgula que **este** deployment gerencia. Use quando houver mais de um deployment para evitar dois sockets do mesmo número. |
| `WHATSAPP_AUTH_DIR` | Não | Diretório persistente; padrão `/app/data/whatsapp-auth`. |
| `WHATSAPP_STATE_DIR` | Não | Diretório do estado durável da camada de confiabilidade (WAL da fila de ingestão + dead letter). Padrão: `<pasta-pai-do-WHATSAPP_AUTH_DIR>/whatsapp-state` — deliberadamente **fora** do auth dir, para que reset de sessão nunca apague mensagens pendentes. Aponte para o mesmo volume persistente (`/app/data`). |
| `WHATSAPP_OUTBOX_RECONCILE_INTERVAL_MS` | Não | Intervalo do worker que reconcilia o outbox (`persist_pending`, `ambiguous`, pendências stale). Padrão: `15000` (15s). Limitado a 1000–3600000. |
| `WHATSAPP_OUTBOX_AMBIGUOUS_GRACE_MS` | Não | Carência antes de marcar um envio `ambiguous` como `failed` quando nenhum eco é encontrado no histórico. Padrão: `600000` (10min). Limitado a 30000–86400000. Durante a carência o reconciliador só adia a decisão. |
| `WHATSAPP_MEDIA_MAX_BYTES` | Não | Limite por arquivo de mídia em bytes; padrão e teto operacional `26214400` (25 MB). |
| `PORT` | Sim (Railway injeta) | `8080`. O domínio público deve usar o mesmo target port. |
| `LOG_LEVEL` | Não | Nível Pino; padrão `warn`. |

## Layout do volume

```
$WHATSAPP_AUTH_DIR/                      <- sessão da conexão legada (número principal), inalterada
$WHATSAPP_AUTH_DIR/connections/<uuid>/   <- sessão de cada conexão adicional
    creds.json
    session.disabled                     <- desconexão explícita (não restaurar)
    session.logged-out                   <- sessão invalidada pelo WhatsApp
    session.identity-rejected            <- sessão autenticada com telefone diferente do cadastro (só secundárias)
$WHATSAPP_STATE_DIR/                     <- estado durável da confiabilidade (independente do auth dir)
    ingestion-wal.jsonl                  <- write-ahead log da fila de ingestão (eventos com falha de gravação)
    ingestion-dead-letter.jsonl          <- eventos esgotados (máx. de tentativas), com motivo explícito
```

- **Nunca apague o volume** para resolver falha de pareamento.
- O diretório legado não é movido nem recriado ao atualizar o serviço.
- Os marcadores são criados/removidos automaticamente; apagar `session.disabled` à mão equivale a autorizar a restauração no próximo boot.

## Aplicação (Railway)

| Variável | Valor |
| --- | --- |
| `WHATSAPP_SERVICE_URL` | Domínio público do serviço Baileys, ex.: `https://whatsapp-baileys-production.up.railway.app` |
| `WHATSAPP_SERVICE_TOKEN` | Mesmo valor de `WHATSAPP_PAIRING_TOKEN` |
| `WHATSAPP_CONNECTION_ID` | Opcional: conexão padrão para as rotas legadas |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SITE_URL` | Configuração normal do app |

## Limites operacionais

- Reconexão exponencial com jitter (5s → teto 5min), máximo de 8 tentativas consecutivas; depois disso o status vira `error` até ação manual.
- Sessão conectada e com identidade verificada zera o contador de tentativas.
- Pareamento: espera de até 10s pelo handshake + 15s pelo código; reutilização do código por 45s; validade de 60s.
- Ingestão em lotes de até 5 chamadas concorrentes; a RPC usa `ON CONFLICT DO NOTHING` por `(conversation_id, external_message_id)`.
- **Outbox de envio**: toda mensagem do painel é registrada em `public.message_outbox` (chave de idempotência do operador) ANTES do `socket.sendMessage()`. Falha de gravação pós-envio vira `persist_pending` (HTTP 202) e o worker conclui quando o banco recupera; timeout durante o disparo vira `ambiguous` (HTTP 202) e o reconciliador decide pelo histórico — **reenvio automático de `ambiguous` é impossível por construção**.
- **Fila durável de ingestão**: evento com falha de persistência entra no WAL local (`WHATSAPP_STATE_DIR`) + espelho em `public.ingestion_queue`, com backoff exponencial e jitter; dreno a cada 5s e após reconexões/`messaging-history.set`; esgotamento vira dead letter com motivo explícito.
- **Fila de perfis**: nomes/fotos de TODOS os contatos de um lote de histórico passam por fila rate-limited (concorrência 5, pacing 150ms, até 3 tentativas) — sem o antigo teto de 50 por sincronização. Nome manual e avatar existente nunca são sobrescritos (regra do banco, migration 0036).
- **Mídia outbound (anexos)**: arquivos/áudio/vídeo seguem por `public.whatsapp_outbound_media_requests` com claim idempotente por `requestId`; o bucket `whatsapp-media` é privado e o download só ocorre sob a sessão autenticada (RLS).
- `/health` não exige token e expõe somente métricas agregadas. `/status`, `/connections`, `/pairing`, `/reconnect`, `/disconnect`, `/reset`, `/send`, `/connections/:id/send` e `/connections/:id/send-media` exigem Bearer.
- Áudio gravado no navegador em `audio/webm` é convertido para `audio/ogg` (Opus) via `ffmpeg` antes do envio como mensagem de voz (`ptt: true`). O Dockerfile do serviço inclui `ffmpeg`.

## Métricas do /health (camada de confiabilidade)

Além dos contadores legados, `/health` expõe (todos agregados, sem PII):

- `received: { live, history }` — mensagens recebidas por origem (`messages_received_total`).
- `persisted` — eventos gravados com sucesso (`messages_persisted_total`).
- `ingestion: { queuePending, recovered, discarded, queued, failed, skipped, corruptLinesSkipped, droppedOverflow }` — estado da fila durável (`ingestion_queue_pending`, `ingestion_recovered_total`, `ingestion_discarded_total` — este último só após esgotar as tentativas, com motivo no log).
- `outbox: { sent, persistFailures, deduplicated, ambiguous, markedAmbiguous, reconciled, sweepFailures, reconcilerEnabled }` — atividade do outbox/reconciliador (`outbox_reconciled_total`).
- `profileSync: { queued, completed, failed, pending }` — fila de nomes/fotos.

Logs são JSON estruturado (Pino) com campos padrão `session_id`, `jid`, `message_id`, `outbox_id`, `state`, `source`, `attempts`, `reason`, `duration_ms`, `count`.

## Diagnóstico

- `pending`: cadastro feito, sem sessão registrada. Gere o código com o **mesmo número** e a **mesma conexão**.
- `disconnected`: sessão caiu e pode estar em backoff, **ou** foi desconectada explicitamente (`auto_connect=false`).
- `error`: logout, divergência de identidade ou limite de tentativas. Verifique o telefone cadastrado; use reconectar ou redefinir sessão.

Logout e divergência de identidade nunca são reconectados automaticamente e nunca apagam credenciais.
