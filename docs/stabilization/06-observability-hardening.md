# Fase 6 — Observabilidade, Segurança Operacional e Hardening

## 1. Escopo e Problemas Eliminados (`AUD-009`, `AUD-010`, `AUD-012`)

Esta fase consolida telemetria estruturada livre de PII/segredos, probes de prontidão e liveness para orquestradores de containers, correlação `x-request-id` ponta a ponta, primitivas criptográficas em tempo constante e cabeçalhos de segurança HTTP completos.

---

## 2. Observabilidade Estruturada e Redação Automática de PII/Segredos

- **`src/lib/observability/logger.ts`**:
  - `redactSensitiveFields()` redige recursivamente chaves sensíveis (`authorization`, `cookie`, `apikey`, `token`, `service_role`, `content`, `text`, `body`, `base64`, `phone`, `email`) e padrões em strings livres (tokens `Bearer`/JWT `eyJ...`, JIDs `@s.whatsapp.net`, telefones E.164 `+55...` e e-mails);
  - `resolveRequestId()` valida `x-request-id` contra regex estrita (`^[A-Za-z0-9._:-]{8,128}$`) para impedir header injection / CRLF splitting, gerando UUIDv4 quando ausente ou inválido.
- **`whatsapp-service/src/http-app.js`**:
  - Propaga `x-request-id` sanitizado em todas as respostas HTTP do conector;
  - Remove `instanceId` (hostname/PID) do endpoint público `/health` e expõe `GET /diagnostics` protegido por `Bearer WHATSAPP_PAIRING_TOKEN` com telemetria completa de sessões, `lifecycleState` e `leaseEpoch`.

---

## 3. Health Checks Reais (`/api/health` e `/ready`)

- **`whatsapp-service` (`GET /ready`)**:
  - Retorna `200 { ready: true }` quando o runtime está ativo com ambos os journals WAL (`ingestion` e `outboundReceipts`) saudáveis, ou `503 { ready: false, reason }` durante drain de `SIGTERM` ou falha de disco/WAL — permitindo que o balanceador pare de encaminhar tráfego antes de encerrar o container.
- **Next.js (`GET /api/health` — `src/app/api/health/route.ts`)**:
  - **Público**: responde apenas `{ status: "ok", timestamp }` (`200`) + `x-request-id`, sem revelar topologia ou estado interno;
  - **Operador autenticado (`Bearer HEALTHCHECK_TOKEN | WHATSAPP_PAIRING_TOKEN` em tempo constante)**: sonda paralelamente Supabase (`/auth/v1/health`) e `whatsapp-service` (`/ready`) com timeout estrito de `2.500ms`, respondendo `200` ou `503` com status sanitizado por dependência.

---

## 4. Segurança Operacional e Cabeçalhos HTTP

- **Verificação criptográfica em tempo constante (`src/lib/http/webhook-signature.ts`)**:
  - `verifyHmacSignature` (`HMAC-SHA256` sobre corpo bruto + `crypto.timingSafeEqual`) e `constantTimeTokenEquals` sem vazamento de comprimento ou timing;
- **Rate limiting em janela deslizante com teto de memória (`src/lib/http/rate-limiter.ts`)**:
  - `createSlidingWindowRateLimiter` com política LRU (`maxKeys`) e cálculo exato de `Retry-After`;
- **Hardening de cabeçalhos Next.js (`next.config.mjs`)**:
  - Adicionados `Permissions-Policy: microphone=(self), camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()` (preservando gravação de áudio no composer e bloqueando sensores desnecessários), `X-DNS-Prefetch-Control: off` e `Cross-Origin-Opener-Policy: same-origin` (ao lado de CSP, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` e `Referrer-Policy`).

---

## 5. Validação Executada

- Testes automatizados em `src/lib/observability/logger.test.ts`, `src/lib/http/webhook-signature.test.ts`, `src/lib/http/rate-limiter.test.ts`, `src/app/api/health/route.test.ts`, `next.config.test.mjs` e `whatsapp-service/src/http-app.test.js` aprovados.
