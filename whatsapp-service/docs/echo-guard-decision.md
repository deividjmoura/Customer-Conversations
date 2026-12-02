# Decisão técnica: proteção contra ecos (outgoing echo guard)

## Contexto

Este serviço é somente leitura no sentido de que o painel não envia mensagens.
Ainda assim, o socket Baileys recebe eventos de mensagens enviadas pela própria
conta vinculada (`key.fromMe === true`) e precisa registrá-las no histórico
como mensagens `outbound`.

## Por que não é necessário um echo guard

1. O serviço não chama `sendMessage` nem envia respostas pelo painel.
2. Mensagens próprias recebidas do WhatsApp são eventos legítimos de histórico,
   não ecos de uma operação de envio iniciada pelo serviço.
3. A tabela `messages` possui unicidade por conversa e ID externo, e a RPC de
   ingestão trata entregas duplicadas de forma idempotente.

Portanto, um fingerprint + TTL para descartar mensagens próprias causaria
perda de histórico e não oferece benefício neste serviço.

## Decisão

**Não implementar** `outgoingEchoGuard`. Persistir eventos `fromMe` como
`direction = 'outbound'`, mantendo o painel estritamente somente leitura.
O painel apenas exibe as mensagens que foram enviadas diretamente no WhatsApp.

## Garantias mantidas

- Mensagens de clientes são persistidas como `inbound`.
- Mensagens enviadas pela conta conectada são persistidas como `outbound`.
- Mensagens próprias não incrementam o contador de não lidas.
- Eventos `requestId` de sincronização de histórico continuam descartados no
  `index.js`.
- Duplicatas são evitadas pela chave externa única por conversa.
- Mensagens de grupos e status continuam fora do escopo.

## Testes associados

- `normalize.test.js`: verifica mensagens `inbound` e `outbound`.
- `normalize.test.js`: verifica descarte de grupos, status, broadcast e LIDs
  sem JID de telefone resolvido.
