# Customer Conversations · Baileys connector

Serviço privado de integração WhatsApp Web via Baileys. Recebe mensagens/eventos de histórico, gerencia sessões isoladas, persiste mensagens e mídias compatíveis e permite envio explícito de texto solicitado por administradores no painel. Não usa WhatsApp Cloud API, não responde automaticamente e não executa comandos/bots de conversa.

## Arquitetura: uma sessão por número, isoladas no mesmo serviço

- O deployment atende **várias conexões** (`whatsapp_connections`), cada uma com:
  - socket Baileys próprio;
  - diretório de autenticação próprio dentro do volume;
  - código de pareamento, contadores de reconexão e timers próprios.
- A **conexão legada** (`WHATSAPP_CONNECTION_ID`) continua usando a **raiz** do volume (`WHATSAPP_AUTH_DIR`), exatamente como antes. Nada é movido, recriado ou reemparelhado: a sessão do número principal permanece intacta.
- Conexões adicionais usam `WHATSAPP_AUTH_DIR/connections/<connection-id>`.
- Endpoints são endereçados por conexão: `/connections/<id>/pairing`, `/status`, `/reconnect`, `/disconnect`, `/reset`.
- As rotas antigas (`/pairing`, `/status`, `/reconnect`, `/reset`) continuam válidas e operam sobre a conexão de `WHATSAPP_CONNECTION_ID` (compatibilidade e rollback).
- `WHATSAPP_MULTI_SESSION=false` restaura o modo estritamente de conexão única. Em cenários com mais de um deployment Railway, use `WHATSAPP_MANAGED_CONNECTION_IDS` para declarar quais conexões cada deployment gerencia (impede dois sockets do mesmo número).

## Fluxo de pareamento por número

1. O administrador escolhe a conexão no app (ou informa um telefone novo).
2. O app resolve o registro **pelo telefone dentro da organização** (`ensure_whatsapp_connection`), reutilizando a conexão existente — inclusive uma conexão com status `error`. Não cria duplicata e **não reescreve o telefone de outra conexão**.
3. O app chama `POST /connections/<id>/pairing` com o telefone.
4. O serviço valida:
   - telefone do corpo = telefone cadastrado na conexão (identidade);
   - sessão ainda não registrada;
   - socket pronto para `requestPairingCode` (aguarda o handshake, não apenas a existência do socket).
5. Código de 8 dígitos é devolvido com `expiresInSeconds` (60s) e reaproveitado por 45s, para não invalidar o código que o usuário está digitando.
6. O administrador informa o código no WhatsApp em **Aparelhos conectados → Conectar um aparelho → Conectar com número de telefone**.

### Códigos de erro do pareamento (repassados à interface)

| `code` | HTTP | Significado / ação |
| --- | --- | --- |
| `session_already_registered` | 409 | A conexão já tem sessão registrada. Use reconectar ou redefinir a sessão. Não gere outro código. |
| `phone_mismatch` | 400 | O telefone enviado não é o telefone cadastrado naquela conexão. Selecione a conexão correta. |
| `connection_disabled` | 409 | A conexão foi desconectada explicitamente. Use reconectar antes de parear. |
| `connection_not_managed` | 409 | O deployment não gerencia essa conexão (`WHATSAPP_MULTI_SESSION`/`WHATSAPP_MANAGED_CONNECTION_IDS`). |
| `socket_not_ready` | 503 | O socket ainda está conectando. Aguarde alguns segundos. |
| `pairing_request_failed` | 502 | O WhatsApp não devolveu código a tempo. Repita com o mesmo número e a mesma conexão. |
| `partial_reset_failed` | 503 | Estado parcial de pareamento não pôde ser limpo. Use `POST /connections/<id>/reset`. |
| `connect_disabled` | 503 | `WHATSAPP_CONNECT_ENABLED` não é `true`. |

## Restauração no boot (o que volta sozinho)

Uma sessão **só** é restaurada automaticamente quando **todas** as condições valem:

1. `auto_connect = true` no banco;
2. não existe o marcador `session.disabled` (desconexão explícita);
3. não existe o marcador `session.logged-out` (WhatsApp invalidou a sessão);
3b. não existe o marcador `session.identity-rejected` (sessão autenticada com
    telefone diferente do cadastrado — gravado somente em conexões secundárias);
4. existe `creds.json` no diretório da conexão;
5. `creds.json` indica `registered: true` (para conexão secundária; a legada aceita arquivo presente mesmo se ilegível, para não derrubar o número principal).

Consequências garantidas:

- conexão recém-cadastrada, sem credenciais, **não** abre socket nem gera QR espontaneamente;
- conexão desconectada pelo operador **não** volta ao reiniciar o serviço;
- logout não é reconectado em loop e **não** apaga credenciais;
- uma falha na sessão secundária não altera status, socket ou contadores da principal.

## Desconectar ≠ excluir

`POST /connections/<id>/disconnect`:

- encerra o socket;
- grava `auto_connect = false` e `connection_status = 'disconnected'`;
- cria o marcador `session.disabled` no diretório da conexão;
- **preserva** credenciais, mensagens, conversas e o registro da conexão;
- não afeta as outras conexões.

`POST /connections/<id>/reconnect` limpa o marcador de desconexão, reabilita `auto_connect` e reabre o socket sem apagar credenciais. A contradição é explícita: se o serviço estiver indisponível, o app informa que a intenção ficou registrada no banco e será aplicada no próximo boot.

O reset (`POST /connections/<id>/reset`) é a única operação que apaga o diretório de autenticação e continua exigindo `{"confirm":true}` quando a sessão está registrada e conectada.

## Histórico e mensagens

- Cada sessão assina `messaging-history.set` e `messages.upsert` (`notify` e `append`).
- Mensagens recebidas e enviadas são normalizadas com identificador estável (`key.id`) e persistidas via RPCs de ingestão, que diferenciam `source = 'live' | 'history'`. O envio de texto é iniciado no painel por admin e a autorização cross-tenant é resolvida antes de chamar o serviço.
- A ingestão é idempotente por `(conversation_id, external_message_id)`; a ordem cronológica vem de `sent_at` + `id`.
- **Sincronização de histórico não incrementa o contador de não lidas** — só mensagens ao vivo recebidas (`direction = 'inbound'`, `source = 'live'`).
- O serviço não inventa histórico: persiste somente eventos disponibilizados pelo WhatsApp.
- Imagens, áudios e vídeos compatíveis entram numa fila limitada, são baixados e enviados ao bucket privado `whatsapp-media`; o limite por arquivo é 25 MiB. Falhas/arquivos acima do limite ficam com status explícito e não impedem a ingestão da mensagem.

## Códigos de fechamento e recuperação

| Código | Significado | Comportamento |
| --- | --- | --- |
| `405` | Versão de cliente rejeitada. | Consulta `fetchLatestBaileysVersion()` por processo; usa a versão embutida se falhar. |
| `401/408/516` antes do pareamento | Estado parcial após `requestPairingCode`. | Limpa **apenas** o diretório daquela conexão e reconecta. Nunca ocorre com sessão registrada. |
| `401` com sessão registrada | Sessão invalidada. | Status `error`, marcador `session.logged-out`, credenciais preservadas. |

Reconexão exponencial com jitter (5s…5min), máximo de 8 tentativas consecutivas; ao atingir o limite o status vira `error` e o serviço aguarda ação manual.

## Contrato HTTP

Autenticação: `Authorization: Bearer <WHATSAPP_PAIRING_TOKEN>` em todas as rotas, exceto `GET /health`.

| Rota | Descrição |
| --- | --- |
| `GET /health` | Métricas agregadas não sensíveis (sem telefone, sem conteúdo, sem código), incluindo `mediaQueueDepth`, `activeMediaDownloads`, `mediaQueued`, `mediaDownloaded`, `mediaDownloadFailed` e `mediaDownloadSkipped`. |
| `GET /connections` | Sessões conhecidas neste processo com estado local. |
| `GET /connections/<id>/status` | `connected`, `registered`, `ready`, `pairingPending`, `lastCloseCode`, `reconnectAttempts`. |
| `POST /connections/<id>/pairing` | `{ "phone": "5547..." }` → `{ code, expiresInSeconds, connectionId, reused }`. |
| `POST /connections/<id>/reconnect` | Reabre o socket sem apagar credenciais. |
| `POST /connections/<id>/disconnect` | Desconexão explícita, sem excluir nada. |
| `POST /connections/<id>/reset` | Limpa o diretório de autenticação; exige `confirm` para sessão registrada e conectada. |
| `POST /send` | Contrato de produção usado pelo app: `{ connectionId, phone, text }` → `{ accepted: true, messageId }`. Usa apenas a sessão do `connectionId`; persiste outbound (`source=live`) antes do aceite. |
| `POST /connections/<id>/send` | Mesmo contrato sem `connectionId` no corpo. |
| `POST /connections/<id>/send-media` | `{ phone, base64, mimeType, filename, caption, ptt, requestId }` → `{ accepted, messageId, mediaStored }`. Valida assinatura real, MIME, extensão e limite de 25 MiB; persiste no bucket privado. A chave `requestId` impede envio duplicado em reenvios e deixa solicitações ambíguas bloqueadas para conferência. |
| `POST /pairing`, `/reconnect`, `/disconnect`, `/reset`; `GET /status` | Rotas legadas da conexão de `WHATSAPP_CONNECTION_ID`. |

A porta vem de `PORT` (Railway injeta `8080`); o domínio público deve usar o mesmo *target port*. Sintoma de porta divergente: 502 em ~1 ms sem log de pareamento.

## Privacidade, idempotência e logs

- Somente chats individuais (`@s.whatsapp.net`); grupos, status, broadcasts e LID isolado são descartados.
- Logs não incluem corpo de mensagens, telefones, códigos, credenciais ou conteúdo de sessão.
- `service_role` e o token de pareamento existem apenas nas variáveis privadas do serviço Railway.\n- Objetos órfãos no bucket privado, sem mensagem associada e com mais de uma hora, são varridos na inicialização e a cada seis horas; falhas de associação também removem o objeto imediatamente.
- Uma falha de persistência é contabilizada em `/health` (`ingestionFailed`) sem interromper o lote.

## Operação

- [ENVIRONMENT.md](./ENVIRONMENT.md) — variáveis e limites.
- [DEPLOY.md](./DEPLOY.md) — deploy e diagnóstico.
- [docs/multi-session-rollout.md](./docs/multi-session-rollout.md) — ordem de aplicação, verificação e rollback.

## Desenvolvimento e testes

Requer Node.js 22+:

```bash
npm install
npm test
```

Os testes não conectam ao WhatsApp nem ao Supabase: sockets, Supabase e sistema de arquivos são substituídos por dublês (incluindo os testes de restauração, concorrência de pareamento, isolamento entre conexões e desconexão).

## Nomes de contatos

O serviço sincroniza nomes recebidos nos eventos `messaging-history.set`, `contacts.upsert` e `contacts.update`, resolvendo LIDs para PN quando o mapeamento está disponível. A sincronização é escopada por conexão e organização; nomes CRM marcados como manuais não são sobrescritos.

O WhatsApp nem sempre disponibiliza o nome salvo na agenda do aparelho. Quando `name` não vem no evento, o serviço usa `verifiedName` ou `notify` (nome público do perfil), sem tentar inferir o nome local.
