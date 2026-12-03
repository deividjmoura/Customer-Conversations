# Envio para grupos e listas de transmissão — contrato, JIDs e limitações

Este documento registra a investigação de comportamento real do Baileys 7.0.0
(código instalado em `whatsapp-service/node_modules/@whiskeysockets/baileys`),
o contrato tipado de envio (individual | group | broadcast) e as garantias de
persistência. Validação: auditoria
`supabase/rls-audit/send-target-audit.mjs` (PostgreSQL descartável) — nenhum
envio real é feito em testes.

## 1. Identificação de JIDs (verificado no código da biblioteca)

| Tipo de conversa | JID canônico | Evidência no Baileys 7.0.0 |
| --- | --- | --- |
| Individual | `<dígitos>@s.whatsapp.net` | `jid-utils.js` — `isPnUser`, `S_WHATSAPP_NET` |
| Grupo | `<dígitos/hífens>@g.us` | `messages-send.js` — `const isGroup = server === 'g.us'`; `jid-utils.js` — `isJidGroup` |
| Lista de transmissão | `<dígitos/hífens>@broadcast` | `jid-utils.js` — `isJidBroadcast = (jid) => jid?.endsWith('@broadcast')` |
| Status (NUNCA destino) | `status@broadcast` | `jid-utils.js` — `isJidStatusBroadcast`; tratado como caso especial em `messages-send.js` (`relayMessage`), nunca como lista |

Os três padrões são os MESMOS usados pela ingestão (migração 0036), pelo
outbox (0035), pela autorização de envio (0037) e pelo normalizador do
serviço (`whatsapp-service/src/outbox.js` → `classifyJid` /
`normalizeSendTarget`). Um JID que não bate com nenhum dos três é recusado
com `400 invalid_send_request` antes de qualquer efeito colateral.

### Regra de ouro

O JID de envio **nunca** vem do navegador. O painel envia apenas o UUID da
conversa aberta; a RPC `send_outbound_target` (0037) resolve o destino a
partir da própria linha da conversa (`chat_type`/`chat_jid`/`chat_name`),
valida tenant (conversa + conexão na mesma organização do usuário) e devolve
`{connection_id, chat_type, target_jid, phone, chat_name}`. O BFF repassa só
o JID validado ao serviço. Manipulação de corpo (`target`, `phone`,
`connectionId` forjados no browser) é irrelevante para o destino — coberto
por teste na rota (`route.test.ts`: corpo malicioso não altera o JID
autorizado).

## 2. Listas de transmissão: comportamento real (investigação)

Diferente de grupos, listas de transmissão no WhatsApp são uma
característica do lado do cliente:

- **Envio de quem possui a lista:** o WhatsApp faz fan-out — cada
  participante recebe uma mensagem individual do dono da lista. Não existe um
  "JID da lista" que o dispositivo pareado envie como um todo; a biblioteca
  não expõe as listas de transmissão da conta (não há RPC de listagem nem
  membership em `messages-send.js`).
- **Recebimento:** mensagens vindas de listas aparecem com
  `remoteJid` `<id>@broadcast` (distinguível por `isJidBroadcast`) e o
  participante não pode "responder à lista" — uma eventual resposta chega
  como mensagem individual do participante, que a ingestão registra como
  conversa individual (correto: não inventamos conversa individual quando o
  alvo é um grupo; o inverso também não acontece).
- **O que o Baileys faz com `sendMessage("<id>@broadcast", …)`:** em
  `relayMessage`, apenas `g.us` e `status@broadcast` têm tratamento
  especial; um `@broadcast` genérico segue o caminho de fan-out normal de
  JID de usuário. Ou seja: a biblioteca NÃO bloqueia o envio, mas a
  efetividade da entrega a um `@broadcast` arbitrário depende do servidor do
  WhatsApp — não há como validar isso sem envio real (proibido por
  política de produção).

Decisão de engenharia: conversas `broadcast` no banco nascem da ingestão de
mensagens reais com JID `@broadcast` (suporte introduzido na 0031). O envio
reutiliza exatamente esse JID. Se o WhatsApp não confirmar a entrega, o
ciclo de reconciliação do outbox classifica o desfecho pelo eco
(`find_outbound_send_echo`): eco => `completed`; carência sem eco =>
`failed` (reenvio manual seguro). O painel distingue "falha de envio"
(erro do serviço) de "falha de persistência" (202 + `persist_pending`), e
nunca oferece reenvio automático em estado ambíguo.

`status@broadcast` é recusado em TODAS as camadas (ingestão 0031/0036,
outbox 0035, autorização 0037, normalizador do serviço): atualização de
status não é lista de transmissão.

## 3. Grupos

- Grupo é identificado pelo JID real `@g.us`; nunca é convertido em telefone
  e nunca dispara para participantes individuais (`sendText` usa o JID da
  conversa; `conversations.customer_id` é nulo para grupos desde a 0031).
- Conexão inválida/desconectada => `409 session_not_connected` /
  `connection_disabled` antes de registrar outbox.
- Grupos que restringem envio a administradores: o WhatsApp devolve erro no
  disparo; o serviço marca o outbox como `failed` (sem eco => sem ambiguidade
  de entrega) e devolve mensagem específica ao painel explicando a
  verificação de permissões do grupo.
- Persistência: `ingest_baileys_message_v3` grava `chat_jid` = JID do grupo,
  `chat_type` = `group`, `sender_jid` do remetente real e não cria
  `customers` para JIDs coletivos (coberto por `send-target-audit.mjs` C2/C3/C5).
- Grupos sincronizados depois (chat novo chegando por histórico/realtime)
  entram pelo mesmo caminho de ingestão: a conversa é criada na primeira
  mensagem e o compositor já funciona porque o envio depende apenas da linha
  da conversa.

## 4. Contrato de envio ponta a ponta

```
Composer (qualquer chat_type)
  → POST /api/conversations/<id>/messages  {text, idempotencyKey}
      (same-origin/CSRF, auth, papel admin; corpo NÃO traz JID)
  → RPC send_outbound_target(<id>)          [fonte confiável do destino]
      → {connection_id, chat_type, target_jid, phone, chat_name}
  → POST <service>/send {connectionId, target:{jid}, phone?, idempotencyKey}
  → sessão da conexão: register_message_outbox (pending) → socket.sendMessage(jid)
      → sent (external_message_id + evento normalizado)
      → ingest_baileys_message_v3 (chat_type derivado do JID)
  → 200 completed | 202 persist_pending|ambiguous (+deduplicated)
```

- Idempotência: uma chave por ação do operador; re-dispatch da mesma chave
  devolve o estado do outbox sem novo disparo (coberto por
  `send-target-audit.mjs` D4 e testes de serviço/runtime).
- Rollout: `send_outbound_message` (0028) permanece intocada; o BFF cai
  para ela quando a 0037 ainda não foi aplicada (`route.test.ts`: caso de
  fallback). O serviço aceita `target` (novo) ou `phone` puro (legado).

## 5. Limitações reais (documentadas, não escondidas na UI)

1. **Anexos em grupo/lista:** o envio de mídia outbound (migrations
   0032/0033 da main) valida MIME/tamanho/bucket privado e tem idempotência
   por `requestId`, porém o compositor expõe anexos apenas para conversas
   `direct`. Isso é intencional até reavaliar o suporte real do Baileys por
   tipo de mídia em `@g.us`/`@broadcast`: habilitar anexos para coletivos
   deve reutilizar o destino tipado `target` e validar cada tipo de mídia
   no grupo/lista antes de expor a opção na UI.
2. **Listas de transmissão:** entrega a `@broadcast` arbitrário depende do
   servidor do WhatsApp (seção 2); o painel mostra o desfecho real
   (enviado / pendente de persistência / falha) e nunca promete entrega.
3. **Permissões de grupo:** envio restrito a admins em grupos é limitado pelo
   próprio WhatsApp; a UI explica o motivo em vez de sugerir retry cego.

## 6. Migrações

- `0037_outbound_target_authorization.sql` (renumerada de 0034 no merge
  com a main, que trouxe as 0032/0033 de mídia e encaminhamento) — nova RPC
  `send_outbound_target(uuid)` (security definer, `search_path=''`,
  somente `authenticated` com EXECUTE; admin-only; tenant fail-closed;
  JID validado por tipo a partir da linha da conversa).
- Nenhuma migração aplicada foi editada; as 0035/0036 não mudaram (o outbox
  e a ingestão já aceitavam JIDs coletivos — verificado na auditoria) e as
  0032/0033 da main (mídia outbound, encaminhamento) foram preservadas.