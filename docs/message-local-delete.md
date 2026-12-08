# Excluir mensagens do painel (exclusão local, #145)

Documento técnico da implementação de **exclusão de mensagens** no dashboard.

## Investigação do Baileys 7.0.0 (capacidade de delete)

Antes de implementar, auditamos a versão instalada (`@whiskeysockets/baileys`
**7.0.0**):

- **Não há método de exclusão no `WASocket`.** `deleteMessage` /
  `requestDeleteMessage` / `deleteForAll` **não existem** nas definições do
  socket (`Socket/index.d.ts`, `messages-send.d.ts`, `messages-recv.d.ts`).
- A única capacidade de delete é o **sync recebido**: o Baileys processa
  `deleteForMe` recebido do WhatsApp (`chat-utils.js`) e emite o evento
  `messages.delete`. Não há API para **iniciar** uma exclusão.
- Conclusão: **nem "excluir para mim", nem "revogar para todos"** são
  disponíveis via Baileys 7.0.0.

Portanto, conforme a issue ("se a exclusão para todos não for suportada,
ofereça apenas a alternativa local claramente rotulada"), implementamos a
**exclusão local (painel)**, explicitamente rotulada — a mensagem é oculta do
painel, mas **permanece no WhatsApp** e o registro/audit trail são preservados.

## Fluxo end-to-end

1. **UI (painel):** cada bolha exibe a ação **Excluir** (hover/foco em
   desktop, toque em mobile), com `aria-label` acessível. Clicar chama
   `onDeleteMessage(message)` e abre o **diálogo de confirmação**
   (`DeleteMessageDialog`).

2. **Diálogo de confirmação:** mostra a prévia da mensagem e um alerta
   **de escopo** explícito: a ação remove a mensagem **apenas do painel
   local**; ela **permanece no WhatsApp** e em outros dispositivos; o registro
   e a auditora são preservados; revogação para todos **não é suportada** pela
   integração Baileys atual. Botões: **Cancelar** e **Excluir do painel**.

3. **API (`DELETE /api/conversations/[id]/messages/[messageId]`):**
   - checagem de origem (CSRF);
   - `guardConversationScope` (org/conexão);
   - exige perfil **admin**;
   - RPC service-role `locally_delete_message(p_conversation_id,
     p_message_id)` valida, sob a organização do usuário, a conversa, a
     mensagem e a permissão, e marca a ocultação local (`locally_deleted_at
     = now()`). Retorna o escopo real
     `{local_only: true, whatsapp_revoked: false}`.
   - erros mapeados: `cross_tenant_message_delete`/`message_not_found` → 404,
     `already_locally_deleted` → 409, `not_authorized` → 403.
   - auditoria `record_admin_access` (fire-and-forget).

4. **Persistência (migration `0049`):** coluna
   `messages.locally_deleted_at timestamptz` (marcador de ocultação local) +
   índice parcial. `list_conversation_messages` passa a filtrar
   `locally_deleted_at is null`, ocultando a mensagem do histórico. **Não é
   `DELETE` físico**, não apaga mídia nem registros relacionados — preserva
   o audit trail e o isolamento multi-tenant.

## Segurança e isolamento multi-tenant

- Validação **server-side** (RPC service-role `security definer`) sob a
  organização do usuário; um UUID de outra org/conversa é recusado com
  `cross_tenant_message_delete` (403/404).
- A ação exige **admin**; o escopo da conversa é validado antes do RPC.
- A exclusão local **não remove** mídias no Storage nem registros de
  forwarding/reply/recibos — apenas marca a ocultação.

## Estados de falha / expirado

- Mensagem já excluída localmente → 409 `already_locally_deleted` (o UI
  mostra o erro no diálogo, sem remover a mensagem).
- Mensagem de outra conversa/org → 404 (não revela existência fora do
  escopo).
- Sessão não conectada / serviço indisponível: a exclusão local é独立 da
  sessão Baileys (é apenas marcador DB), mas o envio/recebimento do WhatsApp
  continua funcionando.

## Migration

- `supabase/migrations/0049_message_local_delete.sql`: coluna
  `locally_deleted_at`, índice parcial, recriação de
  `list_conversation_messages` (filtro) e RPC `locally_delete_message`.
  Idempotente e não destrutiva. **Não aplicada à produção sem autorização
  explícita.**
