# Rollout: pareamento do segundo número e sessões múltiplas

Runbook para levar a correção ao Railway **sem tocar** na sessão do número
principal (`+5547996162721`) e sem perder dados.

## 0. Princípios

- Nada nesta entrega apaga volume, credenciais, conexões, conversas ou mensagens.
- Migrações novas são **aditivas** (colunas com default, tabelas novas, funções novas).
- A RPC antiga de ingestão (`ingest_baileys_message`, 12 parâmetros) permanece instalada para rollback.
- O serviço novo é compatível com o app antigo (rotas legadas preservadas).
- Pareamento só é considerado concluído quando `GET /connections/<id>/status` retornar `connected: true` **e** a interface mostrar a conexão como conectada. Teste automatizado não prova pareamento real.

## 1. Pré-requisitos

- Acesso ao painel Railway (projeto com `customer-conversations-web` e `whatsapp-baileys`).
- Acesso ao Supabase (SQL Editor) e confirmação de que existe backup recente.
- `WHATSAPP_PAIRING_TOKEN` e `WHATSAPP_SERVICE_URL` em mãos (nunca colar token em arquivo versionado).

## 2. Migrações (Supabase → SQL Editor, nesta ordem)

| Ordem | Arquivo | Efeito |
| --- | --- | --- |
| 1 | `0016_connection_lifecycle.sql` | `auto_connect`, `disconnected_at`, RPCs `ensure_whatsapp_connection`, `disconnect_whatsapp_connection`, `enable_whatsapp_connection`, `list_baileys_connections`, `mark_conversation_read`. |
| 2 | `0017_conversation_tags.sql` | Tabelas de etiquetas + RLS + grants de escrita escopados. |
| 3 | `0018_quick_replies.sql` | Tabela de respostas rápidas + RLS + grants. |
| 4 | `0019_message_history_and_pagination.sql` | Coluna `messages.source`, índice de paginação, RPC `ingest_baileys_message_v2`, RPC `list_conversation_messages`. |

Não aplique `0003_seed_demo.sql` em produção (ela agora bloqueia a execução quando encontra dados reais).

Verificação rápida após aplicar:

```sql
select auto_connect from public.whatsapp_connections where id = '<connection-id>';
select proname from pg_proc where proname in (
  'ensure_whatsapp_connection','disconnect_whatsapp_connection',
  'enable_whatsapp_connection','list_baileys_connections',
  'mark_conversation_read','ingest_baileys_message_v2','list_conversation_messages'
);
```

## 3. Serviço Baileys

Variáveis (Railway → serviço `whatsapp-baileys`):

- `WHATSAPP_CONNECT_ENABLED=true`
- `WHATSAPP_CONNECTION_ID=<id do número principal>` — **manter**, é o que preserva a raiz do volume.
- `WHATSAPP_MULTI_SESSION` — omitir (padrão multi-sessão) ou `true`.
- `WHATSAPP_MANAGED_CONNECTION_IDS` — opcional; só usar se houver mais de um deployment do serviço.
- `WHATSAPP_AUTH_DIR` — manter o valor atual (`/app/data/whatsapp-auth`).
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_PAIRING_TOKEN` — inalterados.

Deploy do serviço. Verificação:

```bash
curl -s "$WHATSAPP_SERVICE_URL/health"
curl -s -H "Authorization: Bearer $WHATSAPP_PAIRING_TOKEN" "$WHATSAPP_SERVICE_URL/connections"
curl -s -H "Authorization: Bearer $WHATSAPP_PAIRING_TOKEN" \
  "$WHATSAPP_SERVICE_URL/connections/<id-do-principal>/status"
```

Resultado esperado para o número principal: `registered: true`, `connected: true`,
`explicitlyDisconnected: false`. O diretório de autenticação deve continuar sendo
a raiz do volume (não há arquivos novos em `connections/<id-do-principal>`).

## 4. Aplicação web

Deploy de `customer-conversations-web`. Verificações:

1. Login como administrador.
2. Botão **Conexões** lista os números com status.
3. O número principal aparece conectado e recebendo mensagens.
4. **Conectar WhatsApp** → escolher a conexão do segundo número
   (`203311c6-34d2-49d0-a2f7-b8cd9b22f632`) → o telefone vem preenchido e somente leitura.
5. Gerar o código e digitar no celular do segundo número
   (Aparelhos conectados → Conectar com um aparelho → Conectar com número de telefone).
6. Confirmar em **Conexões** que o segundo número ficou `connected` e que o principal continua `connected`.
7. Enviar uma mensagem real para o segundo número e conferir que ela aparece na conversa e que o contador de não lidas sobe e zera ao abrir.

## 5. Diagnóstico dos erros mais prováveis

| Sintoma | Causa provável | Ação |
| --- | --- | --- |
| 409 `session_already_registered` | A conexão já foi pareada antes. | Não gerar outro código: usar reconectar. Se a sessão estiver inválida, redefinir sessão com `confirm`. |
| 400 `phone_mismatch` | Número digitado diferente do cadastrado na conexão. | Selecionar a conexão correta ou corrigir o cadastro. |
| 409 `connection_disabled` | Conexão desconectada explicitamente. | Usar reconectar. |
| 503 `socket_not_ready` | Handshake ainda em andamento. | Aguardar 5–10s e repetir com o mesmo número. |
| 502 `pairing_request_failed` | WhatsApp não devolveu código em 15s. | Repetir; se persistir, verificar reputação do IP do Railway. |
| 502 sem log no serviço | Porta/domínio divergente (target port). | Conferir `PORT=8080` e o target port do domínio. |

## 6. Rollback

1. **Web**: redeploy da imagem anterior. As migrações aditivas continuam compatíveis.
2. **Serviço**: redeploy da imagem anterior. O serviço antigo continua funcionando com a RPC antiga (12 parâmetros), que não foi removida.
3. Se for necessário desativar multi-sessão sem trocar imagem: `WHATSAPP_MULTI_SESSION=false` + redeploy. Nesse modo o serviço volta a gerenciar somente `WHATSAPP_CONNECTION_ID`.
4. **Não** apague o volume, nem o diretório `connections/`, nem o registro da conexão do segundo número: eles são necessários para a nova tentativa.
