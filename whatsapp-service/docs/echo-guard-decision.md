# Decisão técnica: proteção contra ecos (outgoing echo guard)

## Contexto

No `SEGA_stats_bot/whatsapp-service`, o `createOutgoingEchoGuard` (em
`src/messageSafety.js`) existe porque o bot **envia** mensagens. O WhatsApp
ecoa mensagens enviadas de volta para o socket (como eventos `fromMe`) antes
ou logo após o `sendMessage` retornar. O guard registra fingerprints
(jid + texto) e IDs de mensagens já enviadas para descartar esses ecos e
evitar duplicatas ou processamento indevido.

## Por que não é necessário neste serviço

Este serviço é **estritamente somente leitura**:

1. **Não há envio de mensagens.** Sem `sendMessage`, o WhatsApp não gera
   ecos de mensagens próprias para este socket.
2. **As mensagens próprias são descartadas antecipadamente.** Em
   `whatsapp-service/src/normalize.js`, `normalizeBaileysMessage` retorna
   `null` imediatamente quando `key.fromMe === true`, antes de qualquer
   tentativa de persistência.
3. **Não há respostas automáticas, comandos ou processamento de grupos.**

Portanto, o mecanismo de fingerprint + TTL do SEGA não tem utilidade aqui:
não há mensagens próprias a persistir e não há ecos a descartar.

## Decisão

**Não implementar** o `outgoingEchoGuard`. O descarte antecipado de `fromMe`
em `normalize.js` já cobre completamente o objetivo "nunca persistir
mensagens próprias" e "não criar falsos positivos que descartem mensagens
legítimas de clientes" — implementar o guard adicionaria estado mutável e
complexidade sem benefício.

## Garantias mantidas

- Mensagens `fromMe` (próprias da conta) são descartadas antes da persistência.
- Mensagens de clientes (`notify`/`append`, não `fromMe`) seguem para a
  normalização e persistência normal.
- Eventos `requestId` (sincronização de histórico) são descartados
  defensivemente no `index.js`, independente do eco.

## Testes associados

- `normalize.test.js`: "descarta mensagens enviadas pela própria conta"
  cobre o descarte de `fromMe`.
- `normalize.test.js`: "ignora grupos, status, broadcast e identificadores
  LID" cobre o descarte de eventos não relevantes sem usar eco guard.
