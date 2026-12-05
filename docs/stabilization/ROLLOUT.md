# Plano de Rollout Seguro, Verificação Pós-Deploy, Backup/Restauração e Rollback

## 1. Pré-requisitos, Variáveis de Ambiente e Compatibilidade

As alterações buscam compatibilidade aditiva (padrão *Expand/Contract*); compatibilidade operacional e tempo de bloqueio devem ser validados em staging:
- As migrations `0045_message_integrity_and_delivery.sql` e `0046_whatsapp_session_leases.sql` configuram `set local lock_timeout = '10s'`, adicionam valores de enum (`IF NOT EXISTS`), colunas opcionais (`NULL` / `DEFAULT`), constraints com `NOT VALID` seguido de `VALIDATE CONSTRAINT` (sem varredura sob `ACCESS EXCLUSIVE`), tabelas privadas novas e RPCs novas/estendidas preservando assinaturas legadas;
- Se o banco for atualizado **antes** do código da aplicação e do `whatsapp-service`, a compatibilidade deve ser verificada com as versões reais em staging; não há garantia de zero downtime.

### Matriz de Variáveis de Ambiente e Configurações por Ambiente

| Ambiente / Serviço | Variável / Recurso | Obrigatória? | Estado Necessário |
| --- | --- | --- | --- |
| **Supabase (Banco + Storage + Realtime)** | Bucket `whatsapp-media` (privado) + publicação `supabase_realtime` (`conversations`, `messages`) | Sim | Já existentes nas migrations `0001`–`0044`; nenhuma configuração manual nova exigida no painel Supabase além de PITR/backup diário habilitado |
| **Railway (`whatsapp-service`)** | `WHATSAPP_CONNECT_ENABLED=true`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_PAIRING_TOKEN`, `WHATSAPP_CONNECTION_ID`, `WHATSAPP_AUTH_DIR=/app/data/whatsapp-auth`, `PORT=8080` | Sim | Já presentes no serviço atual; manter volume persistente montado em `/app/data/whatsapp-auth` e **1 réplica ativa** (ou partição explícita via `WHATSAPP_MANAGED_CONNECTION_IDS`) |
| **Railway (`whatsapp-service`)** | `WHATSAPP_INSTANCE_ID` | Opcional | Se omitida, o runtime usa identificador derivado do processo e diretório de autenticação para o lease distribuído (`0046`) |
| **Railway (`whatsapp-service`)** | Healthcheck Path | Recomendado | Configurar `GET /ready` (porta `8080`) para drenagem limpa em rolling deploys |
| **Aplicação Next.js (Vercel / Web)** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `WHATSAPP_SERVICE_URL`, `WHATSAPP_SERVICE_TOKEN` | Sim | Já presentes no ambiente atual (`WHATSAPP_SERVICE_TOKEN` deve coincidir com `WHATSAPP_PAIRING_TOKEN`) |
| **Aplicação Next.js (Vercel / Web)** | `HEALTHCHECK_TOKEN` | Opcional | Token dedicado (`>= 32` chars) para sonda autenticada em `GET /api/health`; se omitido, `WHATSAPP_SERVICE_TOKEN` já é aceito automaticamente como fallback |
| **Aplicação Next.js (Vercel / Web)** | `WHATSAPP_WEBHOOK_SECRET` | Opcional | Segredo HMAC-SHA256 opcional para rejeitar chamadas sem assinatura em `POST /api/whatsapp/webhook` com `401` antes do `503` padrão |

---

## 2. Ordem Exata de Rollout Controlado em Produção

> **Regra de Governança:** Nenhum passo abaixo deve ser executado sem autorização explícita do responsável pela operação.

### Passo 0 — Snapshot Pré-Mudança (Obrigatório)
1. Confirmar backup físico/PITR recente no painel do Supabase (ou extrair `pg_dump --format=custom` lógico de segurança).
2. No container do Railway (`whatsapp-service`), gerar arquivo compacto de segurança do diretório de sessões após parar e drenar o serviço (arquivos em alteração durante um tar podem resultar em backup inconsistente):
   ```bash
   tar -czf /tmp/whatsapp-auth-pre-rollout-$(date -u +%Y%m%dT%H%M%SZ).tar.gz -C "${WHATSAPP_AUTH_DIR:-/app/data/whatsapp-auth}" .
   ```

### Passo 1 — Banco de Dados (Supabase PostgreSQL)
1. Aplicar em ordem estrita:
   - `supabase/migrations/0045_message_integrity_and_delivery.sql`
   - `supabase/migrations/0046_whatsapp_session_leases.sql`
2. Verificar recarga do cache PostgREST (`NOTIFY pgrst, 'reload schema'` já incluído ao final de ambas as migrations).

### Passo 2 — Serviço Conector (`whatsapp-service` / Railway)
1. Confirmar que o serviço está com **1 réplica** (ou partição disjunta em `WHATSAPP_MANAGED_CONNECTION_IDS`) e healthcheck apontando para `GET /ready`.
2. Realizar deploy da nova versão de `whatsapp-service`:
   - Na inicialização, cada sessão adquire seu lease em `private.whatsapp_session_leases`, cria/valida `creds.json.bak`, reprocessa eventuais itens retidos em `.ingestion/` e restaura conexões de forma escalonada (`restoreStaggerMs`).

### Passo 3 — Aplicação Web Next.js (Vercel / Container)
1. Realizar deploy da aplicação Next.js a partir do commit aprovado.

---

## 3. Checklist de Verificação Pós-Deploy (Primeiros 15 Minutos)

1. **Prontidão e Segurança de Diagnóstico**:
   - `curl -i https://<app-domain>/api/health` -> `200 OK` com `x-request-id` e apenas `{ "status": "ok", "timestamp": "..." }`;
   - `curl -i -H "Authorization: Bearer ${HEALTHCHECK_TOKEN:-$WHATSAPP_SERVICE_TOKEN}" https://<app-domain>/api/health` -> `200 OK` com `"checks": { "supabase": "ok", "whatsappService": "ok" }`;
   - `curl -s http://<whatsapp-service>:8080/health` -> `200 OK` expondo apenas `{ "ok": true, "ready": true }`;
   - `curl -s -H "Authorization: Bearer $WHATSAPP_PAIRING_TOKEN" http://<whatsapp-service>:8080/diagnostics` -> verificar `ready: true`, `ingestionPending: 0`, `leaseConflicts: 0`, `credsSaveFailures: 0`, `badSessionCloses: 0` e cada sessão ativa em `state: "connected"`.
2. **Fluxo Funcional Ponta a Ponta**:
   - Abrir `/dashboard` -> verificar carregamento rápido da lista lateral sem erro no console;
   - Enviar 1 mensagem de texto e 1 mídia/áudio/figurinha -> verificar transição monotônica (`sent` -> `delivered` -> `read`);
   - Editar e apagar uma mensagem de teste no celular -> verificar reflexo imediato `(editada)` e `Mensagem apagada` (e `410 Gone` ao tentar abrir mídia revogada);
   - Simular queda de rede por 10s na aba do navegador e reconectar -> verificar banner discreto de reconexão e reidratação sem duplicatas ao voltar a `SUBSCRIBED`.

---

## 4. Procedimento de Restauração de Desastre (Banco + Sessões)

1. **Banco de Dados (Supabase)**:
   - Acionar PITR / restauração de backup lógico para o ponto imediatamente anterior ao incidente e validar contagem/RLS das tabelas críticas (`organizations`, `profiles`, `whatsapp_connections`, `customers`, `conversations`, `messages`).
2. **Volume de Sessões (`whatsapp-service`)**:
   - Caso apenas `creds.json` tenha sido truncado em crash de disco/container, o próprio boot restaura automaticamente a partir de `creds.json.bak` (`credsRestoredFromBackup > 0` em `/diagnostics`).
   - Caso o volume inteiro precise ser restaurado a partir do arquivo `.tar.gz`:
     1. Pausar o container (`WHATSAPP_CONNECT_ENABLED=false` ou stop temporário);
     2. Extrair o backup em `$WHATSAPP_AUTH_DIR` preservando permissões `0700`/`0600`;
     3. religar `WHATSAPP_CONNECT_ENABLED=true`: o serviço adquire novo lease, tenta restaurar as sessões e recuperar o WAL; reconexão sem QR e reconciliação devem ser verificadas em staging com credenciais válidas.

---

## 5. Procedimento de Rollback Seguro

Caso qualquer anomalia operacional exija reversão imediata:

1. **Rollback da Aplicação Web (Vercel)**: promover o deployment anterior na Vercel (validar compatibilidade com `0045` e `0046` em staging).
2. **Rollback do `whatsapp-service` (Railway)**: reverter para o deployment anterior no Railway:
   - O container atual ao receber `SIGTERM` libera os leases em `private.whatsapp_session_leases`;
   - A versão anterior ignora `private.whatsapp_session_leases` e os arquivos auxiliares `creds.json.bak` / `.outbound/`, operando normalmente sobre `creds.json` e `ingest_baileys_message_v3` (cujos parâmetros possuem defaults retrocompatíveis).
3. **Banco de Dados**: **não** executar `DROP COLUMN` ou remoção de enum em produção (preserva histórico; verificar compatibilidade antes da reversão). Não limpar leases ativos: isso pode causar split-brain. Para recuperação, parar todos os proprietários e usar procedimento aprovado e restrito à sessão afetada.

## 6. Limites da evidência

A restauração local de um arquivo tar com WAL sintético não valida PITR Supabase, Storage, autenticação real do WhatsApp ou consistência de um snapshot feito com o serviço em execução. Testar restauração completa e rollback em staging antes de autorizar produção. Proteger e criptografar backups, incluindo a chave do WAL e credenciais. Rate limiting em memória é por processo, não global entre réplicas.
