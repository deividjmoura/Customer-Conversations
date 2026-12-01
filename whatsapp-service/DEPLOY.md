# Deploy e operação do whatsapp-service

## Primeiro deploy

1. Configure o serviço Railway com Root Directory whatsapp-service.
2. Anexe um volume persistente em /app/data.
3. Configure as variáveis descritas em ENVIRONMENT.md.
4. Confirme que WHATSAPP_CONNECTION_ID aponta para a conexão cadastrada na organização correta.
5. Publique e verifique GET /health.
6. Solicite o pareamento pela aplicação e finalize no WhatsApp em Dispositivos conectados.

## Pareamento com falha

O backend registra a conexão antes de solicitar o código. Se o serviço falhar ou expirar, o registro permanece em pending intencionalmente, para ser reutilizado na retentativa. O app retorna mensagem explícita orientando repetir com o mesmo número. Não crie uma conexão nova nem apague a linha existente.

## Retentativas e recuperação

- O serviço tenta reconectar com backoff exponencial e jitter: 5s, 10s, 20s, 40s... até 5 minutos.
- Após 8 tentativas consecutivas, grava error e para a retentativa automática.
- Uma conexão aberta com identidade validada zera o contador.
- Logout ou divergência de identidade não reconectam automaticamente.
- Depois de corrigir o número configurado, envie POST /reconnect com o Bearer token privado ou reinicie o deployment.
- Não compartilhe token, códigos, telefone ou dados de sessão em tickets/logs.

## Health e diagnóstico

GET /health mostra ok, contagem de reconexões, tentativas consecutivas, ingestões aceitas/falhas e horário da última conexão validada. GET /status (autenticado) mostra se há socket ativo e se a sessão está registrada.

| Status do banco | Diagnóstico | Procedimento |
| --- | --- | --- |
| pending | Pareamento ainda não concluído. | Repetir pelo app com o mesmo número e ID. |
| disconnected | Queda transitória/reconexão em curso. | Aguardar backoff e conferir /health. |
| error | Logout, identidade inválida ou limite atingido. | Corrigir identidade e reiniciar ou chamar /reconnect. |

Cada deployment Railway atende uma conexão. Para adicionar outro vendedor, crie outro deployment com outro ID e volume; não compartilhe o diretório de autenticação.