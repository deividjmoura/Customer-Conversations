# Hotfix de persistência WhatsApp — 2026-12-03

## 1. Causa comprovada e limite da evidência

O normalizador em `70eeecd` usava `phoneJid.split(":")[0] + "@s.whatsapp.net"`. Para um PN sem device, o resultado tinha o domínio duplicado. A regex de `ingest_baileys_message_v3` corretamente recusava `p_chat_jid`. O teste `ingestion-contract-audit.mjs` executa o normalizador, captura o payload real de `createSupabaseRpc.ingest` e chama PostgreSQL 16: a expressão antiga resulta em **invalid_message / 22023 / invalid_chat_jid**, enquanto os casos corrigidos persistem e deduplicam.

Isso NÃO prova que todos os 24 erros observados em produção tinham a mesma origem. Não houve acesso aos logs Railway nem consulta de registros reais. Não há evidência de regressão nas validações SQL: elas foram preservadas/endurecidas.

## 2. Correções e arquivos

- `normalize.js`: PN/device canônicos, PN alternativo em LID/participante, PN legado `c.us`, Long serializado, validação estrita sem truncar IDs originais.
- `ingestion-diagnostics.js` / `supabase.js`: HTTP, SQLSTATE, razão de validação allowlisted, origem live/history/outbound, tipo de chat/mensagem e hash de conexão; nunca ecoar corpo PostgREST, texto, JID ou telefone.
- `ingestion-journal.js` / runtime: WAL AES-256-GCM, arquivos 0600/diretório 0700, fsync/rename, lock por identidade, backoff até cinco minutos, replay limitado a 100 por ciclo com circuit breaker de indisponibilidade, IDs originais e escopo por conexão/chat. Lote bruto inteiro é gravado antes de RPC/enriquecimento. LID sem PN fica recuperável. Registros corruptos são preservados e degradam saúde; chave perdida nunca é substituída silenciosamente.
- Runtime/API/UI: UUID de envio, claim durável antes do envio, recibo da confirmação, recuperação somente DB, erro explícito em resultado ambíguo. Repetir UUID já entregue não contata WhatsApp, inclusive offline. A UI conserva UUID em memória/sessionStorage por hash do texto (não armazena o conteúdo no browser storage).
- Histórico: aceita upsert inbound com requestId e mensagens de dispositivo vinculado; solicitação read-only recente por chat com até três páginas de 100, ligada a requestId e sem reenviar mensagens. O alcance depende do histórico disponibilizado pelo WhatsApp, não é garantia de restauração ilimitada.
- `history-page-state.ts`: o refresh de 20s não faz o cursor mais antigo avançar; desempate por ID e esgotamento preservados.
- Mídia: objeto usa SHA-256 completo de chat/ID, sem truncamento/base64 reversível. Não apagar objeto após erro ambíguo de associação: o RPC pode já ter confirmado a referência. Replay faz upsert no mesmo caminho.
- `patch-libsignal-logging.mjs`: patch de instalação versionado/fail-closed de libsignal 6.0.0 remove argumentos de console que incluíam sessões/chaves. Logger interno Baileys silencioso; diagnósticos sanitizados da aplicação continuam ativos. Nenhuma credencial/session reset.
- ESLint correctness baseline, lockfile do serviço e CI com npm ci/audit/lint/test/build/PG.

## 3. Migration

`0034_ingestion_validation_diagnostics.sql`: substitui somente ingest_v3, preserva assinatura/escopo/grants e adiciona razões seguras para invalid_message; rejeita NULL/Infinity nos campos obrigatórios. Independente de 0032/0033. Testada apenas em PostgreSQL 16 descartável, inclusive reaplicação duas vezes e após 0031. **Não aplicada em produção e não é pré-requisito para a correção do normalizador.** A aplicação é decisão explícita do operador.

## 4. Validações locais executadas

- Lint: passou (regras de correção, não uma auditoria estática completa).
- TypeScript: passou.
- Frontend/API: 369 testes / 50 arquivos passaram.
- Serviço: 195 testes passaram; sockets sintéticos, nenhum envio WhatsApp real.
- PostgreSQL 16: 71 RLS/tenancy/mídia/forwarding + 18 grupos/broadcast/mídia + 22 contrato de ingestão = 111 assertions passaram.
- Reaplicação ordenada de 0031/0032/0033 seguida de 0034 duas vezes: passou, seguida das mesmas 111 assertions. Reaplicar somente 0031 após 0032 rebaixa attach_v2 e falha o teste de documentos (não é ordem válida); reexecutar em ordem resolve. Teste separado sem 0032/0033: 18+22 assertions passaram, além do teste de texto UUID que proíbe chamar claims de 0033.
- Next.js production build: passou, sem segredos/serviços de produção.
- npm audit raiz e serviço: zero vulnerabilidades conhecidas.
- npm ci do serviço executou os dois patches de dependência e os testes passaram após instalação limpa.
- git diff --check: passou no checkpoint anterior à documentação; repetir antes do commit.

CI remoto deve ser consultado pelo SHA final; estes resultados locais não equivalem a CI nem a smoke de produção.

## 5. Operação segura e limites remanescentes

- WAL/recibos estão em `$WHATSAPP_AUTH_DIR/.ingestion` e `.outbound`, no volume persistente existente; a limpeza de auth legada preserva explicitamente ambos e `connections`. Não há movimentação de credenciais existentes. Binários usam base64 no envelope criptografado para evitar arrays JSON excessivos.
- Chaves `.key` devem ser preservadas junto aos registros em backup restrito. Criptografia local não protege contra administrador comprometido do host que possua a chave. Não publicar/backupar em Git.
- Uma única instância escritora por volume/conta. Locks são locais ao processo, não um protocolo multi-writer. O deployment não deve compartilhar o mesmo volume entre réplicas escritoras.
- `/health` expõe contagens sem conteúdo (pending/recovered/unreadable e pedidos de histórico). `ok=false` indica falha de inicialização/corrupção. Pending pode crescer com indisponibilidade prolongada. É necessário monitorar espaço livre/idade do backlog no volume. Não há quota que descarte mensagens automaticamente; disco cheio deve ser tratado como incidente de durabilidade, não apagando backlog.
- Recibos outbound são retidos sem expiração automática para não reabrir janela de duplicação. Não existe coleta automática segura ainda. Registros `sending` após falha/interrupção são deliberadamente ambíguos e bloqueiam reenvio: conferência de histórico/operador necessária, nunca reenviar automaticamente.
- Clientes legados do serviço sem requestId não têm deduplicação de requisição; a deduplicação por ID WhatsApp permanece. Web atualizado sempre envia UUID.
- SessionStorage conserva UUID na mesma aba/reload; não garante continuidade em outro navegador/aba ou quando storage é desabilitado.
- Histórico anterior à instalação do WAL depende das páginas que WhatsApp disponibiliza. A ausência de resposta remota não deve ser representada como recuperação concluída.
- Uploads que retornem erro após commit podem ficar órfãos se a mensagem jamais reconciliar; nunca remover sem auditoria de referências. Rotina automática de GC está fora deste hotfix e deve ser conciliada com #86.
- #86 foi integrada na main por outra frente em a42f9cd durante este trabalho. A branch foi reconciliada preservando mídia/documentos/forwarding e os testes das duas frentes. Texto comum com UUID usa recibo local sem exigir 0033; forwarding conserva a claim SQL. Mídia entregue agora também grava bytes criptografados/completion no WAL e reconcilia ingestão/arquivo/claim sem resend. GC é adiado enquanto houver backlog ou saúde degradada.

## 6. PRs, coordenação, deploy e branches

Coordenação em #81, incluindo reprodução PG e pedido de revisão cruzada. O agente de #86 informou autorização explícita do usuário e integrou-a em a42f9cd (CI 47024534184 verde); recebemos a informação após abrir #87 e reconciliamos os conflitos na branch atual. #69 permanece draft preservada. A correção de domínio também foi identificada pelo agente de #86; o hotfix não descarta o trabalho dele.

Histórico anterior: #85 já integrado em `70eeecd`; status de deployment GitHub 8244427299 foi success, mas não é prova de runtime saudável. PR #87 aberta. Este hotfix ainda exige CI/revisão e decisão de integração. Nenhum deploy manual, alteração de env, aplicação SQL em produção, pareamento, reset ou envio real foi executado.

Nenhuma branch removida neste checkpoint. A listagem remota foi inspecionada, mas branches com trabalho exclusivo, #69, #86, main e tags permanecem protegidas. Exclusão só após prova de preservação; merge squash não deve ser confundido com ausência de trabalho exclusivo.

Bloqueios humanos: acesso observacional autorizado a logs/runtime para atribuir os erros reais e validar recuperação; aplicação explícita de migration pelo operador se desejada; revisão cruzada e reconciliação de #86/#69; dimensionamento/monitoramento do volume e política de retenção segura.
