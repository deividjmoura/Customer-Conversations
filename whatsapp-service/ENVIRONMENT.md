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
- `/health` não exige token e expõe somente métricas agregadas. `/status`, `/connections`, `/pairing`, `/reconnect`, `/disconnect` e `/reset` exigem Bearer.

## Diagnóstico

- `pending`: cadastro feito, sem sessão registrada. Gere o código com o **mesmo número** e a **mesma conexão**.
- `disconnected`: sessão caiu e pode estar em backoff, **ou** foi desconectada explicitamente (`auto_connect=false`).
- `error`: logout, divergência de identidade ou limite de tentativas. Verifique o telefone cadastrado; use reconectar ou redefinir sessão.

Logout e divergência de identidade nunca são reconectados automaticamente e nunca apagam credenciais.


## Mídia outbound

- O serviço aceita arquivos de até 25 MiB por envio.
- MIME, assinatura binária e extensão são validados no serviço; o frontend não é uma fronteira de segurança.
- O bucket `whatsapp-media` permanece privado e a leitura continua passando pela rota autenticada que emite URL assinada.
- O container Docker instala FFmpeg para converter gravações WebM do navegador em Ogg/Opus antes do envio como áudio/nota de voz.
- As migrations `20261202210000_whatsapp_document_media.sql` e `20261202220000_whatsapp_outbound_media_idempotency.sql` precisam estar aplicadas no Supabase de destino antes de habilitar o envio de documentos. A segunda migration também cria a RPC de varredura de objetos órfãos; o serviço executa a limpeza na inicialização e a cada seis horas.


- `WHATSAPP_MEDIA_MAX_BYTES` (opcional, padrão `26214400`): limite máximo de mídia outbound em bytes. O bucket privado impõe teto fixo de 25 MiB; valores fora de `1..26214400` usam o padrão. Configure o mesmo valor nas variáveis privadas do serviço Baileys e do app web e reinicie ambos após alterações.
