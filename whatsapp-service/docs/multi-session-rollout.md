# Rollout: pareamento do segundo número e sessões múltiplas

Runbook para levar a correção ao Railway **sem tocar** na sessão do número
principal (`+5547996162721`) e sem perder dados.

## 0. Princípios

- Nada nesta entrega apaga volume, credenciais, conexões, conversas ou mensagens.
- Migrações novas são **aditivas** (colunas, índices, tabelas, políticas e funções); a 0023 disponibiliza uma RPC de exclusão restrita ao serviço, mas nenhuma linha é excluída por aplicar a migration.
- O status de produção não pode ser inferido deste runbook: consulte `SUPABASE.md` e confirme no projeto Supabase de destino antes de executar qualquer SQL.
- A RPC antiga de ingestão (`ingest_baileys_message`, 12 parâmetros) permanece instalada para rollback.
- O serviço novo é compatível com o app antigo (rotas legadas preservadas).
- Pareamento só é considerado concluído quando `GET /connections/<id>/status` retornar `connected: true` **e** a interface mostrar a conexão como conectada. Teste automatizado não prova pareamento real.

## 1. Pré-requisitos

- Acesso ao painel Railway (projeto com `customer-conversations-web` e `whatsapp-baileys`).
- Acesso ao Supabase (SQL Editor) e confirmação de que existe backup recente.
- `WHATSAPP_PAIRING_TOKEN` e `WHATSAPP_SERVICE_URL` em mãos (nunca colar token em arquivo versionado).

## 2. Migrações (Supabase → SQL Editor, nesta ordem)

A produção já publicou `0016_list_baileys_connections.sql` (RPC de inventário
para o serviço) e `0017_whatsapp_connection_realtime.sql` (status ao vivo no
painel). A integração renumerou as migrações da estabilização para não
sobrescrevê-las. Ordem de aplicação:

| Ordem | Arquivo | Efeito |
| --- | --- | --- |
| 1 | `0018_connection_lifecycle.sql` | `auto_connect`, `disconnected_at`, RPCs `ensure_whatsapp_connection` (rejeita `p_account_type NULL`), `disconnect_whatsapp_connection`, `enable_whatsapp_connection`, `list_baileys_connections` (superconjunto: `connection_id`/`auto_connect` novos **+** `id`/`account_type` preservados da 0016), `mark_conversation_read`. |
| 2 | `0019_conversation_tags.sql` | Tabelas de etiquetas + RLS + grants de escrita escopados. |
| 3 | `0020_quick_replies.sql` | Tabela de respostas rápidas + RLS + grants. |
| 4 | `0021_message_history_and_pagination.sql` | Coluna `messages.source`, índice de paginação, RPC `ingest_baileys_message_v2`, RPC `list_conversation_messages`. |
| 5 | `0022_prevent_whatsapp_connection_phone_reassignment.sql` | Endurece `register_whatsapp_connection`: nunca reescreve o telefone de uma conexão, valida `p_account_type` (incluindo NULL) e rejeita telefone/ID de outra conexão. |
| 6 | `0023_crm_notes_workflow_and_safe_connection_delete.sql` | Notas de clientes, ações de workflow e RPC de exclusão segura restrita ao `service_role`. |
| 7 | `0024_crm_rpc_invoker_rls.sql` | Converte RPCs do CRM para invoker com RLS e grants de coluna. |
| 8 | `0025_whatsapp_media_storage.sql` | Bucket privado `whatsapp-media`, status/metadata e RPC de anexação de mídia restrita ao serviço. |
| 9 | `0026_global_whatsapp_phone_uniqueness.sql` | Índice único global de telefone; aborta se já existirem duplicados. |
| 10 | `0027_restore_active_seller_connections.sql` | Restaura o filtro de vendedores ativos no inventário Baileys. |
| 11 | `0028_scoped_outbound_send_authorization.sql` | RPC de envio que valida admin e garante que conversa, conexão e cliente/telefone pertencem ao mesmo tenant. |

Não aplique `0003_seed_demo.sql` em produção (ela contém dados fictícios e não pertence ao lote operacional). Antes de iniciar, confirme no [SUPABASE.md](../../SUPABASE.md) o estado migration a migration: `0016`–`0017` têm evidência documental histórica; `0001`–`0015` são baseline presumido; `0018`–`0028` não têm evidência de aplicação no ambiente de produção neste repositório. Essa classificação precisa ser confirmada no painel/SQL Editor de destino.

**Compatibilidade de inventário (`list_baileys_connections`)**: a nova versão da
0018 devolve `connection_id`, `phone_number`, `auto_connect`, `connection_status`
**e** preserva `id`, `account_type` da produção. Por isso:

- Runtime **antigo** (em execução) reiniciando **depois** das migrações: segue
  restaurando normalmente — lê `item.id` e `connection.account_type`, que
  continuam presentes.
- Runtime **novo** implantado **antes** das migrações: também funciona — lê
  `connection_id ?? id` e trata `auto_connect` ausente como `true`.
- A ordem migrações → deploy do serviço segue recomendada, mas uma reinicialização
  do serviço antigo no intervalo **não** derruba mais a sessão principal.

**Escopo da restauração (`s.active`)**: a 0018 perdeu o filtro da 0016 e passou a
devolver também conexões de vendedores **inativos**, que o serviço restaurava no
boot. A 0027 restaura o contrato — `where s.active = true` — sem alterar dados:
somente conexões de vendedores ativos entram no inventário de restauração. A
conexão legada (`WHATSAPP_CONNECTION_ID`) segue restaurada mesmo ausente do
inventário (o runtime a trata como alvo próprio). Encerrar o socket **ao vivo**
de um vendedor recém-desativado é encerramento de ciclo de vida e permanece sob
responsabilidade própria do fluxo de ciclo de vida do serviço.

Verificação rápida após aplicar:

```sql
select auto_connect from public.whatsapp_connections where id = '<connection-id>';
select proname from pg_proc where proname in (
  'ensure_whatsapp_connection','disconnect_whatsapp_connection',
  'enable_whatsapp_connection','list_baileys_connections',
  'mark_conversation_read','ingest_baileys_message_v2','list_conversation_messages',
  'send_outbound_message','attach_baileys_message_media'
);
```

Verifique também os grants sem executar um envio real:

```sql
select
  has_function_privilege('authenticated', 'public.send_outbound_message(uuid)', 'execute') as authenticated_can_authorize_send,
  has_function_privilege('anon', 'public.send_outbound_message(uuid)', 'execute') as anon_can_authorize_send;
```

Esperado: `true`, `false`. O teste negativo com conexão de outro tenant pertence ao banco descartável de auditoria; não crie dados inconsistentes em produção para reproduzi-lo.

Antes de aplicar `0026`, confira se o índice global poderá ser criado:

```sql
select phone_number, count(*)
from public.whatsapp_connections
group by phone_number
having count(*) > 1;
```

O resultado deve ser vazio. Não altere/apague registros automaticamente para contornar duplicidade; resolva cada caso deliberadamente e com backup.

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

## 5.1 Compatibilidade do layout do volume (sessões secundárias antigas)

O runtime de produção anterior guardava conexões adicionais em
`$WHATSAPP_AUTH_DIR.connections/<uuid>` (irmão do volume, sem barra). O runtime
da integração usa `$WHATSAPP_AUTH_DIR/connections/<uuid>`. Na resolução do
diretório, se o caminho canônico não existe e o irmão antigo sim, o caminho
antigo é adotado — uma sessão secundária pareada antes da atualização continua
válida e não precisa re-pareamento. O número principal continua invariavelmente
na raiz do volume.

## 5.2 Envio de mensagens (`POST /send`)

A rota autenticada do app (`POST /api/conversations/[id]/messages`) chama o
serviço Baileys:

```bash
curl -X POST "$WHATSAPP_SERVICE_URL/send" \
  -H "Authorization: Bearer $WHATSAPP_PAIRING_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"<uuid>","phone":"5511999999999","text":"Mensagem"}'
```

- A sessão usada é sempre a do `connectionId` informado — uma conexão nunca
  envia pela sessão de outra conta.
- A mensagem é persistida (`direction=outbound`, `source=live`) **antes** do
  aceite; a RPC deduplica por `(conversation_id, external_message_id)`, então o
  `messages.upsert` com `requestId` que também chega é inofensivo.
- Erros específicos: 409 `session_not_connected` / `connection_disabled`,
  502 `send_failed` / `send_message_id_missing` / `send_persist_failed` /
  `send_persist_unverified`, 400 `invalid_send_request`.
- Também existe a rota escopada `POST /connections/<id>/send` com o mesmo
  contrato (sem `connectionId` no corpo).

## 6. Rollback

1. **Web**: redeploy da imagem anterior. As migrações aditivas continuam compatíveis.
2. **Serviço**: redeploy da imagem anterior. O serviço antigo continua funcionando com a RPC antiga (12 parâmetros), que não foi removida.
3. Se for necessário desativar multi-sessão sem trocar imagem: `WHATSAPP_MULTI_SESSION=false` + redeploy. Nesse modo o serviço volta a gerenciar somente `WHATSAPP_CONNECTION_ID`.
4. **Não** apague o volume, nem o diretório `connections/`, nem o registro da conexão do segundo número: eles são necessários para a nova tentativa.

## Diagnóstico de `service_unreachable` no pareamento (issue #27)

Quando o painel informa "serviço WhatsApp indisponível", a chamada
`customer-conversations-web → whatsapp-baileys` falhou **antes** do fluxo de
pareamento. O backend agora classifica a causa da rede e registra uma linha
JSON sanitizada (sem URL, token, telefone, IDs de sessão ou conteúdo):

```json
{"scope":"whatsapp_service_call","action":"pairing","connection":"203311c6…","network":{"code":"…","errorName":"…","causeCode":"…"}}
```

| `code` | Causa provável | Ação |
| --- | --- | --- |
| `service_not_configured` | `WHATSAPP_SERVICE_URL`/`WHATSAPP_SERVICE_TOKEN` ausentes no serviço web. | Configurar variáveis e redeploy. |
| `dns_failure` (`ENOTFOUND`, `EAI_AGAIN`) | `*.railway.internal` não resolveu: serviço de outro projeto/ambiente ou host errado. | Conferir host e ambiente no Railway. |
| `connection_refused` (`ECONNREFUSED`) | Host resolveu, mas a porta privada não está aberta: porta interna não configurada no target ou serviço reiniciando. | Habilitar a rede privada na porta 8080 do serviço Baileys. |
| `timeout` (`TimeoutError`) | Rede privada parcial (região distinta) ou serviço travado. | Comparar regiões dos serviços; testar `/health` pelo domínio público. |
| `connection_reset` / `network_unreachable` / `tls_error` | Rede instável ou `https` contra endpoint interno em HTTP. | Usar `http://` para `*.railway.internal`. |
| `service_error` / código específico | O Baileys **respondeu** (HTTP 4xx/5xx). Veja `error` e o log do Baileys. | Seguir o runbook de pareamento (seção 5). |

O serviço Baileys escuta em `0.0.0.0` (portas pública e privada) e os estágios
internos do pareamento registram o motivo técnico original em
`WhatsApp pairing stage failed.` com `stage` (`get_configured_phone`,
`request_pairing_code`) e `causeCode` — sempre sem telefone ou código de
pareamento. A prontidão do socket segue a documentação upstream do Baileys
(`connection == "connecting"` ou evento `qr`); só altere com evidência
reproduzível (testes cobrem os estágios atuais).

### Validação do destino privado a partir do serviço web

Requisitos da rede privada do Railway: mesmo projeto **e** ambiente, mesma
região, e a porta interna habilitada no serviço alvo (o `bind 0.0.0.0` já está
garantido no código). Valide no shell do serviço web (Railway → Service → Shell):

```bash
node -e "fetch('http://whatsapp-baileys.railway.internal:8080/health').then(r=>r.text().then(t=>console.log(r.status,t))).catch(e=>console.error(e.name,e.cause?.code??e.message))"
```

- `200 {…}` → rede privada OK; se o painel ainda falhar, o problema está no
  fluxo do pareamento (ver `stage` nos logs do Baileys).
- `ENOTFOUND` → DNS privado: confirme projeto/ambiente e o nome do serviço.
- `ECONNREFUSED` → porta interna não habilitada no serviço Baileys.
- `TimeoutError` → região distinta ou rede parcial.

**Limite deste repositório**: o ambiente de desenvolvimento/testes não tem
acesso à rede privada do Railway, então esta validação só pode ser executada
por quem tem shell no serviço. O tratamento de cada falha está coberto por
testes automatizados (`connection-service.test.ts` e os testes do
`whatsapp-service`).

## Diagnóstico: cadastro e pareamento de novos números

O fluxo completo é: painel → `POST /api/whatsapp/pairing` (admin) →
`ensure_whatsapp_connection`/`register_whatsapp_connection` (RPC) →
`callConnectionService("pairing")` → `POST /connections/<uuid>/pairing`
(bearer) → runtime multi-sessão → código → painel. Cada etapa publica um
código rastreável nos logs (issue #27) e uma mensagem segura na interface.

### Variáveis necessárias (checklist)

Serviço **web** (Railway → `customer-conversations-web`):

- `WHATSAPP_SERVICE_URL` — URL interna do Baileys (ex.: `http://whatsapp-baileys.railway.internal:8080`). Sem isso, nenhum código é gerado.
- `WHATSAPP_SERVICE_TOKEN` — MESMO valor do `WHATSAPP_PAIRING_TOKEN` do serviço Baileys.
- `WHATSAPP_CONNECTION_ID` — uuid do número principal (habilita o fallback legado só para ele).
- `NEXT_PUBLIC_SITE_URL` — origem canônica do painel (o guard também aceita o host da própria requisição).

Serviço **Baileys** (Railway → `whatsapp-baileys`):

- `WHATSAPP_CONNECT_ENABLED=true`.
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` — usados por `get_baileys_connection_identity` e afins.
- `WHATSAPP_PAIRING_TOKEN` — igual ao `WHATSAPP_SERVICE_TOKEN` do web.
- `WHATSAPP_MULTI_SESSION` — omitido (multi-sessão ativa) ou `true`.
- `WHATSAPP_MANAGED_CONNECTION_IDS` — **se preenchido, cada uuid novo precisa entrar na lista** (ou o pareamento falha com `connection_not_managed`). Deixe vazio para o deployment gerenciar todas as conexões.
- `WHATSAPP_AUTH_DIR` — manter `/app/data/whatsapp-auth` (volume). Novos números usam `connections/<uuid>` dentro dele; a raiz continua sendo do número principal.

### Triagem rápida (2 minutos, pelos logs)

| Sintoma na interface | `code` no log do web (`whatsapp_service_call`) | Fronteira | Ação |
| --- | --- | --- | --- |
| "serviço não está configurado" | `service_not_configured` | web sem env | definir `WHATSAPP_SERVICE_URL`/`WHATSAPP_SERVICE_TOKEN` |
| "indisponível" | `dns_failure`/`connection_refused`/`timeout`/`tls_error` | web → Baileys | rede privada/URL interna (ver comando acima) |
| "indisponível" | `pairing_failed` + log `WhatsApp operation failed` no Baileys | Baileys → Supabase | conferir `SUPABASE_URL`/service key; `identity_lookup_failed` aparece no `stage` |
| "modo de conexão única" / "não é gerenciada" | `connection_not_managed` | runtime do Baileys | `WHATSAPP_MULTI_SESSION=false`? remover allowlist ou incluir o uuid |
| "não está ativado" | `connect_disabled` | config do Baileys | `WHATSAPP_CONNECT_ENABLED=true` |
| "não corresponde ao número cadastrado" | `phone_mismatch` | cadastro vs informado | conferir o número no painel (normalização E.164) |
| "já possui uma sessão registrada" | `session_already_registered` | sessão pareada | usar "Redefinir" na conexão antes de regerar código |
| "aguarde alguns segundos" | `socket_not_ready` | handshake em curso | aguardar e repetir; reuso do código dentro do cooldown |

Códigos do runtime (`stage` no log do Baileys): `get_configured_phone` (falha ao
ler o cadastro) e `request_pairing_code` (timeout do stanza/erro do WhatsApp).

### Procedimento manual para o primeiro número novo

1. Painel → Conexões WhatsApp → **Nova conexão** (ou "Conectar" numa conexão existente).
2. Informe o telefone com DDD (Brasileiros sem DDI recebem +55); escolha o tipo de conta.
3. Confira no log do web: `whatsapp_service_call` com `action=pairing` — qualquer falha aparece com `code` da tabela acima.
4. O código de 8 dígitos aparece no modal; digite no WhatsApp do novo número em até 60s (validade do código).
5. Durante o pareamento, o Baileys cria `connections/<uuid>/` no volume — a sessão principal (raiz do volume) não é tocada.
6. Ao conectar, o status vira `connected` (RPC `set_baileys_connection_status`) e chega ao painel via Realtime/refresh.
7. Se o código expirar ou falhar, repita com o **mesmo número**: dentro do cooldown de 45s o mesmo código é reapresentado (`reused`), depois disso um novo é gerado.
8. Nunca pareie o mesmo número em dois deployments (`WHATSAPP_MANAGED_CONNECTION_IDS` existe justamente para dividir deployments).
