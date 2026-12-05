# Fase 4 — Estabilização de Conexão WhatsApp e Recuperação

## 1. Escopo e Problemas Eliminados (`AUD-001`, `AUD-006`, `AUD-011`)

Esta fase estabiliza o ciclo de vida das sessões Baileys em produção contra split-brain (`440 connectionReplaced`), loops infinitos de reconexão em sessões corrompidas (`500 badSession`) ou flapping, truncamento de `creds.json` em crashes/OOM, sockets zumbis e quedas de deploy (`SIGTERM`).

---

## 2. Máquina de Estados Explícita (`SESSION_STATES`)

Cada `WhatsAppSession` agora mantém e expõe `lifecycleState` (em `status()`) com transições explícitas e auditáveis:

- `disconnected`: sessão desligada ou aguardando ação manual;
- `connecting`: handshake inicial WebSocket/Noise em andamento;
- `qr_pending`: socket aguardando QR / código de pareamento (`requestPairingCode`);
- `connected`: autenticada e identidade de telefone verificada contra o banco;
- `reconnecting`: aguardando timer de backoff exponencial com jitter;
- `conflict_paused`: pausada após `440 connectionReplaced` ou lease retido por outra instância;
- `logged_out`: revogada pelo WhatsApp (`401`/`403`) — exige novo pareamento;
- `corrupted`: interrompida após 3 falhas consecutivas `500 badSession` (`session.corrupted`).

---

## 3. Lease Distribuído PostgreSQL (`0046_whatsapp_session_leases.sql`)

Para eliminar guerras de reconexão `440 connectionReplaced` durante rolling deploys no Railway ou réplicas acidentais:

- Tabela `private.whatsapp_session_leases` (sem acesso direto a nenhum role cliente; `ON DELETE CASCADE` para `whatsapp_connections`);
- RPCs `service_role` `acquire_whatsapp_session_lease(p_connection_id, p_holder_id, p_ttl_seconds)` e `release_whatsapp_session_lease(p_connection_id, p_holder_id)` com incremento monotônico de `lease_epoch`;
- Heartbeat periódico (`30s`, TTL `90s`): se uma instância perde o lease durante congelamento de processo, ela cerca (`fence`) imediatamente o socket local sem disputar reconexão;
- No `SIGTERM`, a instância antiga drena o servidor HTTP, conclui escritas pendentes de `creds.update` e executa `release_whatsapp_session_lease`, permitindo handoff imediato para o novo container sem erro `440` e sem sobrescrever `connection_status = 'disconnected'` das sessões ativas.

---

## 4. Tratamento Específico por `DisconnectReason`, Persistência Atômica e Watchdog

1. **Classificação determinística (`classifyDisconnectReason`)**:
   - `401` / `403` (registrado): transição imediata para `logged_out`, grava marcador `session.logged-out`, nunca reconecta sozinho;
   - `440` (`connectionReplaced`): libera lease local e entra em `conflict_paused` com cooldown (`45s` + jitter), evitando ping-pong de sessões;
   - `515` (`restartRequired`): reinício imediato (`250ms`) sem penalizar `reconnectAttempts`;
   - `500` (`badSession`): após 3 ocorrências consecutivas fora da janela estável, grava `session.corrupted`, marca status `error` e interrompe o loop;
   - `408` / `428`: backoff exponencial com jitter (`reconnectDelayMs`), resetando `reconnectAttempts` **somente** após janela estável (`stableOpenWindowMs = 60s`), impedindo que quedas sub-segundo zerem o contador indefinidamente.
2. **Backup atômico e auto-recuperação de `creds.json`**:
   - Escritas de `creds.update` são serializadas por sessão (`credsSavePromise`) e geram `creds.json.bak` via arquivo temporário + `fsync` + `rename` atômico;
   - Antes de `useMultiFileAuthState`, `healCorruptedCredsIfNeeded()` detecta `creds.json` truncado/ilegível e restaura automaticamente a partir de `creds.json.bak`.
3. **Limpeza de listeners, Boot escalonado e Watchdog de Socket Zumbi**:
   - `disposeSocket()` remove todos os listeners de `socket.ev` e `socket.ws` ao encerrar/substituir sockets, eliminando retenção de closures no heap V8;
   - `init()` escalona a restauração de múltiplas sessões (`restoreStaggerMs`) para evitar thundering herd;
   - `checkSessionHealth()` inspeciona periodicamente `socket.ws.readyState` e recicla sockets presos em `CLOSING`/`CLOSED` após `zombieGraceMs`.

---

## 5. Validação Executada

- **PostgreSQL 17.12 (`npm run test:db`)**: migration `0046_whatsapp_session_leases.sql` + `supabase/rls-audit/session-lease-audit.mjs` aprovadas (exclusão mútua entre réplicas, renovação por heartbeat, proteção contra release cruzado, incremento de `lease_epoch` após expiração TTL, bloqueio `42501` para `authenticated`).
- **Testes automatizados `whatsapp-service`**: cobertura unitária e de integração para lease distribuído, `440`, `3x 500 badSession`, auto-recuperação de `creds.json` truncado e reciclagem de socket zumbi pelo watchdog.
