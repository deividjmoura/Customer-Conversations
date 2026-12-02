# Deploy e operação do whatsapp-service

## Primeiro deploy

1. Configure o serviço Railway com Root Directory `whatsapp-service`.
2. Anexe um volume persistente em `/app/data`.
3. Configure as variáveis descritas em `ENVIRONMENT.md`.
4. Confirme que `WHATSAPP_CONNECTION_ID` aponta para a conexão cadastrada na organização correta.
5. Confirme que Railway injeta `PORT=8080` e que o domínio público tem target port **8080**, exatamente igual à porta escutada pelo processo.
6. Publique e verifique `GET /health`.
7. Solicite o pareamento pela aplicação e finalize no WhatsApp em **Aparelhos conectados → Conectar um aparelho → Conectar com número de telefone**.

## Pareamento com falha

O backend registra a conexão antes de solicitar o código. Se o serviço falhar ou expirar, o registro permanece em pending intencionalmente, para ser reutilizado na retentativa. O app retorna mensagem explícita orientando repetir com o mesmo número. Não crie uma conexão nova nem apague a linha existente.

## `Invalid buffer` durante o pareamento

Quando o log do Baileys contém `unexpected error in 'handling notification'` com `Invalid buffer` em `toRequiredBuffer` / `processNotification`, verifique se ocorreu durante `link_code_companion_reg`. O WhatsApp pode enviar uma notificação preliminar sem os campos criptográficos usados na resposta completa do pareamento. A versão upstream `7.0.0` não valida esse caso antes de ler os buffers.

O serviço aplica um patch local, versionado em `scripts/patch-baileys-pairing-notification.mjs`, pelo `postinstall`: a notificação sem `primary_identity_pub` é ignorada sem registrar o payload; a notificação completa continua no fluxo normal. O patch é idempotente e falha o build se a versão ou o trecho instalado não corresponder ao esperado. O Dockerfile copia `scripts/` antes de executar `npm install` para garantir que o hook exista no build.

Esse guard evita a exceção causada pela notificação incompleta, mas não implementa etapas novas de passkey/Business nem garante que o WhatsApp aceite o vínculo. Se houver nova rejeição, preserve as credenciais e diagnostique o próximo código/erro; não apague o volume como primeira medida.

## Retentativas e recuperação

- O serviço tenta reconectar com backoff exponencial e jitter: 5s, 10s, 20s, 40s... até 5 minutos.
- Após 8 tentativas consecutivas, grava error e para a retentativa automática.
- Uma conexão aberta com identidade validada zera o contador.
- Logout ou divergência de identidade não reconectam automaticamente.
- Depois de corrigir o número configurado, envie `POST /reconnect` com o Bearer token privado ou reinicie o deployment.
- Em sessão ainda não registrada, fechamento `401` ou `408` limpa automaticamente credenciais parciais e reconecta sem consumir o limite de tentativas.
- Em sessão registrada, `401` grava `error` e nunca apaga o volume automaticamente. Para recuperação deliberada, use `POST /reset` autenticado. O endpoint retorna `409` se a sessão estiver registrada e conectada, salvo quando o corpo contém `{"confirm":true}`. O reset apaga as credenciais, zera os contadores e inicia um socket limpo.
- `405` indica rejeição da versão do WhatsApp Web/IP. O serviço busca a versão atual com `fetchLatestBaileysVersion()` e usa a versão embutida se a busca falhar. Se persistir, investigue reputação/bloqueio do IP do Railway.
- `POST /pairing` reutiliza o código do mesmo telefone por 45 segundos e sempre informa `expiresInSeconds`; a validade padrão do código é 60 segundos.
- Não compartilhe token, códigos, telefone ou dados de sessão em tickets/logs.

## Health e diagnóstico

`GET /health` mostra métricas agregadas. `GET /status` (Bearer) informa `connected`, `registered`, `ready`, `lastCloseCode`, `reconnectAttempts` e `pairingPending`.

| Status do banco | Diagnóstico | Procedimento |
| --- | --- | --- |
| pending | Pareamento ainda não concluído. | Repetir pelo app com o mesmo número e ID. |
| disconnected | Queda transitória/reconexão em curso. | Aguardar backoff e conferir /health. |
| error | Logout, identidade inválida ou limite atingido. | Corrigir identidade e reiniciar ou chamar /reconnect. |

**Diagnóstico de porta:** um `POST /pairing` que retorna 502 em aproximadamente 1 ms, sem log do processo, aponta para target port divergente. Compare o `PORT` do container (8080 no Railway) com a porta configurada no domínio público. Não investigue primeiro o telefone nem apague o volume.

Cada deployment Railway atende uma conexão. Para adicionar outro vendedor, crie outro deployment com outro ID e volume; não compartilhe o diretório de autenticação.