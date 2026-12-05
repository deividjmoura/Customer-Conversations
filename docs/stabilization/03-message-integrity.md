# Fase 3 — Integridade de Mensagens Inbound e Outbound (`03-message-integrity.md`)

- **Migration aditiva (Expand/Contract):** `supabase/migrations/0045_message_integrity_and_delivery.sql`
- **Validação em PostgreSQL 17.12 real:** `supabase/rls-audit/message-integrity-audit.mjs` (`npm run test:db`)

---

## 1. Integridade Inbound

1. **Idempotência transacional sem tempestades espúrias de Realtime (`ingest_baileys_message_v3`):**
   - Mantida a restrição única `(conversation_id, external_message_id)` e adicionado caminho rápido idempotente que **não gera escrita MVCC (`xmin` inalterado)** em `customers`, `conversations` ou `messages` quando uma mensagem já ingerida chega novamente via `messages.upsert` ou `messaging-history.set` (salvo quando corrige um nome placeholder igual ao telefone ou avança `last_message_at`).
   - Validado em PostgreSQL 17.12 real com `20` chamadas concorrentes (`Promise.all`) para um JID direto inédito: zero erros `23505`, exatamente `1` cliente, `1` conversa e `1` mensagem criada.
2. **Suporte completo a contêineres e mensagens de protocolo (`whatsapp-service/src/normalize.js` + `apply_baileys_message_mutation`):**
   - Desembrulho recursivo de `ephemeralMessage`, `viewOnceMessage`, `viewOnceMessageV2`, `viewOnceMessageV2Extension` (áudio/voz view-once), `documentWithCaptionMessage` e `deviceSentMessage` (envios feitos a partir do celular vinculado).
   - Tratamento não-destrutivo e isolado por `(connection_id, chat_jid, external_message_id)` para:
     - **Edições (`MESSAGE_EDIT` / `editedMessage`):** atualiza `content` e registra `edited_at` (exibido como *editada* na interface).
     - **Revogações (`REVOKE`):** marca `revoked_at` preservando o registro forense/auditoria no banco, renderizando *Mensagem apagada* na interface e bloqueando reencaminhamento (`authorize_message_forward`).
     - **Reações (`reactionMessage`):** armazena mapa JSONB `reactions` (adição/substituição/remoção por participante, limitado a 50 entradas) e exibe contadores de reação na bolha.
   - Frames internos de controle (`HISTORY_SYNC_NOTIFICATION`, `APP_STATE_SYNC_KEY_SHARE`, `EPHEMERAL_SETTING`, etc.) são classificados explicitamente em `metrics.protocolControlIgnored`.
3. **Índice em memória no WAL encriptado (`IngestionJournal`):**
   - Eliminada a decifragem AES-256-GCM repetitiva a cada 5s de arquivos `.wal` cujo `nextAttempt` ainda não venceu, mantendo descoberta integral de arquivos novos/corrompidos.

---

## 2. Integridade Outbound e Status de Entrega

1. **Estado explícito `unknown` (`ambiguous` / `resultado_desconhecido`) e reconciliação automática via eco `fromMe`:**
   - Quando `socket.sendMessage` falha ou sofre timeout **após** o disparo na rede, tanto o recibo local encriptado (`outboundReceipts`) quanto as tabelas `whatsapp_outbound_text_requests` / `whatsapp_outbound_media_requests` transitam explicitamente para `unknown` (`outcomeState: "unknown"`), impedindo retransmissão cega e entrega duplicada ao cliente.
   - Assim que o WhatsApp entrega o eco autoritativo `fromMe` (`messages.upsert`), o recibo `unknown` é reconciliado automaticamente para `sent` / `persisted` (tanto no PostgreSQL quanto no WAL local), permitindo que novas consultas com o mesmo `requestId` recebam `{ accepted: true, duplicate: true, messageId }` sem novo envio.
2. **Progressão monotônica de entrega (`messages.update` → `update_baileys_message_status`):**
   - Mensagens `outbound` nascem com `status = 'sent'` e progridem monotonicamente (`pending` → `ambiguous` → `sent` → `delivered` → `read`; `failed` apenas antes da confirmação de servidor), impedindo que ACKs fora de ordem rebaixem uma mensagem já `read` para `delivered` ou `sent`.
3. **Envio de mídia habilitado para grupos e listas (`POST /api/conversations/[id]/media`):**
   - A rota de mídia passa a autorizar via `send_outbound_target` (com fallback seguro para `send_outbound_message`), habilitando anexos em grupos (`@g.us`) e listas de transmissão (`@broadcast`) e alinhando `authorize_message_forward` com o bloqueio de purga (`connection_deleting`, `0039`).
