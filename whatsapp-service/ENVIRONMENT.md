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
| `WHATSAPP_INSTANCE_ID` | Não | Identificador explícito da instância para lease distribuído (`0046`). Se omitido, usa `RAILWAY_REPLICA_ID` ou `hostname:pid` automaticamente. |
| `WHATSAPP_AUTH_DIR` | Não | Diretório persistente; padrão `/app/data/whatsapp-auth`. |
| `WHATSAPP_MEDIA_MAX_BYTES` | Não | Limite por arquivo de mídia em bytes; padrão e teto operacional `26214400` (25 MB). |
| `PORT` | Sim (Railway injeta) | `8080`. O domínio público deve usar o mesmo target port. |
| `LOG_LEVEL` | Não | Nível Pino; padrão `warn`. |

## Layout do volume

```
$WHATSAPP_AUTH_DIR/                      <- sessão da conexão legada (número principal), inalterada
    creds.json                           <- credenciais ativas da sessão legada
    creds.json.bak                       <- backup atômico validado (fsync + rename)
    .ingestion/                          <- WAL durável criptografado (AES-256-GCM) de entrada
    .outbound/                           <- recibos duráveis de envios com desfecho ambíguo (unknown)
$WHATSAPP_AUTH_DIR/connections/<uuid>/   <- sessão de cada conexão adicional
    creds.json
    creds.json.bak
    session.disabled                     <- desconexão explícita (não restaurar)
    session.logged-out                   <- sessão invalidada pelo WhatsApp
    session.identity-rejected            <- sessão autenticada com telefone diferente do cadastro (só secundárias)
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

- Reconexão exponencial com jitter (5s → teto 60s), máximo de 20 tentativas rápidas consecutivas; depois disso o status vira `error` mantendo retentativa contínua de recuperação em segundo plano a cada 60s.
- Sessão conectada e com identidade verificada zera o contador de tentativas e mantém lease distribuído no PostgreSQL (`0046`) com heartbeat a cada 30s (TTL 90s).
- Pareamento: espera de até 10s pelo handshake + 15s pelo código; reutilização do código por 45s; validade de 60s.
- Ingestão em lotes de até 5 chamadas concorrentes; a RPC `ingest_baileys_message_v3` evita escrita espúria em reentregas idempotentes por `(conversation_id, external_message_id)`.
- `/health` público não exige token e expõe apenas `{ ok, ready }`; `/ready` retorna `200`/`503` para readiness do orquestrador. `/diagnostics`, `/health` completo (com Bearer), `/status`, `/connections`, `/pairing`, `/reconnect`, `/disconnect`, `/reset`, `/send` e `/connections/:id/send-media` exigem Bearer (`WHATSAPP_PAIRING_TOKEN`).
- Áudio gravado no navegador em `audio/webm` é convertido para `audio/ogg` (Opus) via `ffmpeg` antes do envio como mensagem de voz (`ptt: true`). O Dockerfile do serviço inclui `ffmpeg`.

## Diagnóstico

- `pending`: cadastro feito, sem sessão registrada. Gere o código com o **mesmo número** e a **mesma conexão**.
- `disconnected`: sessão caiu e pode estar em backoff, **ou** foi desconectada explicitamente (`auto_connect=false`).
- `error`: logout, divergência de identidade ou limite de tentativas. Verifique o telefone cadastrado; use reconectar ou redefinir sessão.

Logout e divergência de identidade nunca são reconectados automaticamente e nunca apagam credenciais.
