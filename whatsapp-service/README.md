# Customer Conversations · Baileys connector

Serviço privado de ingestão de mensagens recebidas via sessão WhatsApp Web vinculada. Usa Baileys, não usa WhatsApp Cloud API e não envia mensagens, respostas ou comandos.

## Arquitetura e limite de conexão

- Cada deployment do serviço suporta **uma única conexão WhatsApp**, definida por `WHATSAPP_CONNECTION_ID`.
- O proxy da aplicação Vercel também usa um único `WHATSAPP_CONNECTION_ID` por deployment. Portanto, a arquitetura atual é de uma conexão por conjunto Vercel + Railway. Para vários vendedores/conexões no mesmo app, será necessário redesenhar o roteamento para resolver o connection ID pelo tenant autenticado e manter sessões isoladas por ID, ou separar também o deployment da aplicação.
- O mesmo processo, socket, volume de autenticação e conjunto de métricas pertencem exclusivamente a esse ID.
- Para operar vários vendedores/conexões, crie um deployment Railway separado para cada conexão, com `WHATSAPP_CONNECTION_ID`, volume de autenticação e token próprios. Não compartilhe o volume entre deployments.
- O endpoint `/pairing` só gera código para o telefone cadastrado na conexão configurada. A rota administrativa do app registra/atualiza a conexão antes de solicitar o código.

## Fluxo de pareamento e retentativa

1. O administrador informa o número no app.
2. O app normaliza o telefone e registra ou atualiza a conexão existente, preservando o ID e o vendedor.
3. O app solicita o código ao endpoint privado `POST /pairing`.
4. O serviço valida o token, a identidade do telefone configurado e solicita o código ao Baileys, com timeout de 15 segundos.
5. O administrador informa o código no WhatsApp em **Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone**.

Se o Railway estiver indisponível, ainda iniciando ou não devolver o código, o app informa que **a conexão foi registrada, mas o pareamento falhou**. A conexão permanece cadastrada com estado pendente para permitir retentativa. O administrador deve repetir o fluxo com o **mesmo número e a mesma conexão**. Não exclua o registro, não crie outro ID e não apague o volume para contornar uma falha transitória.

A repetição do registro é idempotente para o mesmo `WHATSAPP_CONNECTION_ID`: atualiza telefone/tipo na conexão da organização autorizada e preserva o vendedor. Números já vinculados a outra conexão continuam bloqueados.

## Ciclo de vida, retry e recuperação

- Reconexão exponencial com jitter: base 5s, 10s, 20s, 40s... até o teto de 5 minutos.
- No máximo 8 tentativas consecutivas. O contador zera quando a sessão conecta e a identidade é verificada.
- Ao atingir o limite, o serviço grava estado `error` e aguarda reinício manual ou agendado.
- Logout e divergência de identidade não são retentados automaticamente.
- Após corrigir o telefone cadastrado no banco, o administrador pode chamar `POST /reconnect` com o token privado para limpar a rejeição anterior e iniciar nova verificação. Alternativamente, reinicie o deployment.
- O serviço impede chamadas concorrentes de `connect()`, encerra socket antigo antes de substituí-lo e ignora eventos de fechamento de sockets obsoletos.

## Diagnóstico

| Estado | Significado | Ação |
| --- | --- | --- |
| `pending` | Registro criado, mas pareamento/sessão ainda não concluído. | Repetir pareamento com o mesmo número e ID; conferir `/health` e `/status`. |
| `disconnected` | Sessão caiu por falha transitória ou ainda está reconectando. | Aguardar backoff; observar `reconnectAttempts` em `/health`. |
| `error` | Logout, divergência de identidade ou limite de tentativas. | Conferir telefone configurado e identidade; depois reiniciar ou usar `POST /reconnect` quando aplicável. |

`GET /health` expõe apenas métricas operacionais não sensíveis: número total de reconexões, tentativas consecutivas, ingestões bem-sucedidas/falhas e horário da última conexão verificada. `GET /status` exige token e informa estado da sessão.

## Privacidade, idempotência e logs

- Somente chats individuais com JID `@s.whatsapp.net`.
- Grupos, status, broadcasts, LID isolado e mensagens próprias são descartados.
- Histórico completo é desativado; mídias não são baixadas.
- Ingestão é processada em lotes com concorrência máxima 5. Falhas individuais são contabilizadas sem interromper o restante do lote.
- A persistência usa RPC idempotente no Supabase e a chave única `(conversation_id, external_message_id)` impede duplicação.
- Logs não incluem corpo de mensagens, telefones, códigos de pareamento, credenciais ou conteúdo de sessão. Logs operacionais usam mensagens genéricas.
- A chave `service_role` e o token de pareamento existem somente em variáveis privadas do serviço Railway e no proxy server-side da Vercel.

## Operação e configuração

- [ENVIRONMENT.md](./ENVIRONMENT.md): variáveis e limites operacionais.
- [DEPLOY.md](./DEPLOY.md): deploy, retentativas e diagnóstico.

## Desenvolvimento e testes

Requer Node.js 22+:

```bash
npm install
npm test
```

Os testes não conectam ao WhatsApp nem acessam o Supabase.
