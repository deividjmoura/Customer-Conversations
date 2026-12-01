# Variáveis do deployment Railway (whatsapp-service)

Cada deployment atende **uma conexão**. O app Vercel também mantém um WHATSAPP_CONNECTION_ID único no ambiente de produção. Assim, o escopo atual é uma conexão por conjunto Vercel + Railway. Para múltiplas conexões em um mesmo app, será necessário resolver o connection ID pelo tenant autenticado e separar sockets/volumes por conexão, ou usar deployments separados de Vercel e Railway. Use um volume próprio e um WHATSAPP_CONNECTION_ID exclusivo por deployment Railway.

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| WHATSAPP_CONNECT_ENABLED | Sim | true para iniciar o socket. |
| SUPABASE_URL | Sim | URL HTTPS do projeto Supabase. |
| SUPABASE_SERVICE_ROLE_KEY | Sim | Segredo privado do serviço. Nunca colocar na Vercel ou no navegador. |
| WHATSAPP_CONNECTION_ID | Sim | UUID de uma conexão existente no Supabase. |
| WHATSAPP_PAIRING_TOKEN | Sim | Token aleatório forte, com no mínimo 32 caracteres. |
| WHATSAPP_AUTH_DIR | Não | Diretório persistente; padrão /app/data/whatsapp-auth. |
| PORT | Sim (Railway injeta) | Porta HTTP; Railway injeta `8080`. O domínio público deve usar o mesmo target port. Fallback local: `8080`. |
| LOG_LEVEL | Não | Nível Pino; padrão warn. |

A Vercel recebe apenas WHATSAPP_SERVICE_URL, WHATSAPP_SERVICE_TOKEN (mesmo valor de WHATSAPP_PAIRING_TOKEN), WHATSAPP_CONNECTION_ID e NEXT_PUBLIC_SITE_URL. Nunca exponha tokens em variáveis NEXT_PUBLIC_*.

## Limites operacionais

- Reconexão exponencial com jitter, começando em 5s, teto de 5 minutos e máximo de 8 tentativas consecutivas.
- Uma sessão conectada e verificada zera o contador de tentativas.
- Após 8 falhas, o status vira error; reinicie o deployment ou faça `POST /reconnect` autenticado.
- `POST /reset` autenticado limpa o diretório de autenticação e reinicia o socket. Se a sessão estiver registrada e conectada, exige `{"confirm":true}`.
- `WHATSAPP_PAIR_PHONE` não é uma variável utilizada pelo serviço e não deve ser configurada. Mantenha somente uma definição de `WHATSAPP_AUTH_DIR`.
- POST /pairing limita a espera do Baileys a 15s. O servidor HTTP limita request, headers e keep-alive.
- /health não exige token e expõe somente métricas agregadas não sensíveis. /status, /pairing e /reconnect exigem Bearer token.
- Mensagens são ingeridas em lotes de até 5. A RPC do banco usa ON CONFLICT (conversation_id, external_message_id) DO NOTHING, mantendo idempotência.

## Diagnóstico

- pending: conexão cadastrada, aguardando pareamento. Repita o pareamento com o mesmo número e conexão.
- disconnected: sessão caiu e pode estar em backoff.
- error: logout, identidade divergente ou limite de retentativas. Corrija o telefone/identidade e reinicie ou chame POST /reconnect.
- Não apague o volume de autenticação para resolver falhas transitórias. Isso pode forçar um novo pareamento.