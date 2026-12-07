# Responder mensagens com quote visual (#144)

Documento técnico da implementação de **responder mensagens** (reply) no
dashboard, complementando o encaminhar (forwarding, migration `0033`).

## Fluxo end-to-end

1. **UI (painel):** cada bolha de mensagem exibe o botão **Responder** ao
   hover/foco em desktop (`md:group-hover/msg`, `md:group-focus-within/msg`) e
   sempre visível por toque em mobile — sempre com `aria-label` acessível
   (não depende apenas de hover). Clicar em **Responder** chama
   `onReplyMessage(message)`.

2. **UI (compositor):** o shell guarda o estado de reply por conversa
   (`replyTo[conversationId]`) e o compositor mostra a **quote visual** (autor +
   trecho) com botão **Cancelar resposta**. O envio comum continua igual; o
   compositor não inventa a citação — ela vem da mensagem já carregada.

3. **API (`POST /api/conversations/[id]/messages`):** recebe `repliedToMessageId`.
   Se presente, chama o RPC `authorize_message_reply_reference(p_conversation_id,
   p_replied_to_message_id)` (service-role), que valida sob a organização do
   usuário que a mensagem citada pertence à **mesma conversa e mesma org** e
   retorna a quote canônica (`content`, `sender_name`, `message_type`). Em caso
   de falha (`cross_tenant_reply_reference`), retorna 422 e **não cita nada** —
   nunca se inventa uma referência inexistente. A citação é então enviada ao
   serviço como `quotedMessage` junto do `repliedToMessageId`.

4. **Serviço Baileys (`POST /send` → `runtime.send` → `sendText`):** o
   `handleSend` threada `repliedToMessageId` e `quotedMessage`; o `sendText`
   reconstrói um `WAMessage` mínimo usando `external_message_id` do WhatsApp (nunca o UUID interno do banco), define `fromMe` a partir da direção e `participant` para mensagens de grupo, e chama
   `socket.sendMessage(jid, payload, { quoted })`. O Baileys **7.0.0 suporta**
   quoted messages via `MiscMessageGenerationOptions.quoted`.

5. **Persistência:** após o envio confirmado, `mark_baileys_message_replied`
   (service-role, migration `0048`) grava `replied_to_message_id` na mensagem
   enviada. A citação é best-effort (como `mark_baileys_message_forwarded`) e
   não altera a mensagem citada.

## Segurança e isolamento multi-tenant

- A validação da citação é **server-side** (RPC service-role com
  `security definer`), sob a organização do usuário; um UUID de outra
  organização/conversa é recusado com `cross_tenant_reply_reference` (403/422).
- A mensagem enviada só pode citar mensagens da **mesma conversa**.
- O `replied_to_message_id` é `uuid references messages(id) on delete set null`;
  o índice é parcial (`where replied_to_message_id is not null`).
- Idempotência: o hash de requestId inclui `repliedToMessageId`, evitando
  duplicação de envio ao repetir o mesmo reply.

## Mensagens históricas / sem metadados

- Mensagens antigas sem `replied_to_message_id` renderizam sem indicador de
  resposta — não há regressão.
- Se `repliedToMessageId` for enviado sem `quotedMessage` (mensagem citada
  sem conteúdo legível, ex.: mídia sem legenda), o serviço envia **sem quote**
  para não inventar conteúdo; o vínculo `replied_to_message_id` ainda é
  persistido.

## Mobile

- Em mobile (< `md`) os botões **Responder** e **Encaminhar** são visíveis por
  toque (a regra de opacity é `md:`-scoped), fornecendo a alternativa
  acessível ao gesture de arrastar. Isso evita conflito com rolagem vertical,
  seleção de texto, mídia e gestures de sistema.

## Migration

- `supabase/migrations/0048_message_reply.sql`: coluna
  `messages.replied_to_message_id`, índice parcial, recriação de
  `list_conversation_messages` (exposição via PostgREST) e os RPCs
  `authorize_message_reply_reference` e `mark_baileys_message_replied`.
  Idempotente e não destrutiva. **Não aplicada à produção sem autorização
  explícita.**


## Chave canônica de citação

A referência do banco (`messages.id`) é um UUID interno e **não** é o
identificador de mensagem esperado pelo WhatsApp. A RPC também devolve
`messages.external_message_id`, `direction`, `sender_jid` e metadados de
mídia. O serviço usa o identificador externo em `quoted.key.id`, deriva
`quoted.key.fromMe` da direção e usa `sender_jid` como `participant` em
grupos. Se esses metadados essenciais não existem, mantém-se a referência
interna no painel e a mensagem é enviada sem citação WhatsApp.
