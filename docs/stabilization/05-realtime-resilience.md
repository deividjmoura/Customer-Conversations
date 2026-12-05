# Fase 5 — Robustez Realtime, Reidratação e Resiliência de Rede

## 1. Escopo e Problemas Eliminados (`AUD-007`)

Antes desta fase, `DashboardShell` assinava os canais Supabase Realtime (`dashboard:conversations` e `dashboard:whatsapp-connections`) sem callback de status (`.subscribe()`), sem detecção de queda (`TIMED_OUT`, `CHANNEL_ERROR`, `CLOSED`), sem reidratação ao recuperar rede (`online`) ou retornar de aba hibernada (`visibilitychange`), e executava um `setInterval(..., 60_000)` incondicional de `router.refresh()` mesmo com WebSocket 100% saudável.

---

## 2. Coordenador de Resiliência Realtime (`src/lib/whatsapp/realtime-resilience.ts`)

Criado o rastreador determinístico `createRealtimeResilienceTracker()`:

1. **Monitoramento de saúde dos canais (`connecting` | `subscribed` | `degraded`)**:
   - Monitora `SUBSCRIBED`, `TIMED_OUT`, `CHANNEL_ERROR` e `CLOSED` nos canais de conversas e conexões;
   - Ao transitar de `degraded` de volta para `subscribed`, dispara reidratação imediata (`reason: "channel_recovered"`) das conversas e dos chats abertos (`fetchMessages(id, { force: true })`).
2. **Recuperação em eventos de rede e hibernação de aba**:
   - Listener `window` `"online"`: reidrata imediatamente após queda de Wi-Fi/rede móvel (`reason: "network_online"`);
   - Listener `document` `"visibilitychange"`: reidrata ao retornar de aba oculta por `>= 15s` ou quando o canal esteve degradado (`reason: "tab_resumed"`);
   - **Cooldown anti-tempestade (`minRehydrateIntervalMs = 3_000ms`)**: evita rajadas de requisições quando múltiplos eventos (`online` + `visibilitychange` + `SUBSCRIBED`) disparam em sequência.
3. **Polling adaptativo inteligente**:
   - Canal saudável (`subscribed`): varredura silenciosa espaçada (`180_000ms`), eliminando `router.refresh()` desnecessários a cada minuto;
   - Canal degradado (`degraded`): fallback ativo a cada `20_000ms` (somente com aba visível) + banner discreto `role="status"` (`"Reconectando canal em tempo real · sincronização automática ativa"`), removido automaticamente assim que `SUBSCRIBED` se restabelece.

---

## 3. Resolução Monotônica de Conflitos Fora de Ordem (`mergeConversationMessages`)

- `src/lib/whatsapp/merge-conversation-messages.ts` agora aplica resolução monotônica por campo ao mesclar snapshots HTTP e eventos Realtime concorrentes:
  - **Status de entrega**: progressão monotônica (`pending`/`ambiguous` -> `sent` -> `delivered` -> `read`), impedindo que uma resposta HTTP antiga regrida `"read"` para `"sent"`;
  - **Tombstone de revogação (`revoked_at`)**: irreversível — pacotes atrasados nunca restauram texto apagado;
  - **Edições (`edited_at`)**: vence sempre o maior timestamp de edição;
  - **Mídia pronta (`media_status: "ready"`)**: não regride para `"pending"`.
- `src/lib/whatsapp/realtime-inbox.ts` e `DashboardShell`: eventos `UPDATE` em `messages` agora atualizam imediatamente o preview lateral (`"Mensagem apagada"`, texto editado e `last_message_status`) sem exigir `router.refresh()`.

---

## 4. Validação Executada

- Testes unitários em `src/lib/whatsapp/realtime-resilience.test.ts` e `src/lib/whatsapp/merge-conversation-messages.test.ts`;
- Suíte completa `npm test`, `npm run lint` e `npm run typecheck` aprovadas sem regressões.
