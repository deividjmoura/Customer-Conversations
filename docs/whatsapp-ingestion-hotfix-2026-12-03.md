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
- Serviço: 196 testes passaram; sockets sintéticos, nenhum envio WhatsApp real.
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

## 7. Checkpoint remoto e inventário final

Código reconciliado em `d9f8793909bd6996c4d1ffc9d970299d74e66b32` (hotfix `48360a1` + merge da main `a42f9cd`). CI **47025769534: 3/3 success**, terminado 03:13:06 UTC, incluindo 369 testes web, 195 serviço, 111 assertions PostgreSQL 16, lint/typecheck/build/audits. A PR #87 permanece aberta, sem conflitos, **sem review cruzado registrado**; não houve merge deste hotfix. Uma atualização documental posterior não altera esse SHA de código validado; consultar também CI do HEAD final.

Deployment GitHub **8245192588**, SHA `a42f9cd`, ambiente customer-conversations/production: **success** às 03:05:05 UTC. É o deploy de #86, não da fila durável desta PR, e não foi validado com logs Railway nem dados reais. Supabase não conectado e ferramenta Railway indisponível na consulta da sessão. Não há afirmação de correção observada em produção.

PRs integradas no ciclo anterior: #82 `729e293` (dependências), #83 `5bc8eb0` (UI/diagnóstico), #84 `838ea72` (PG grupos), #85 `70eeecd` (foco/expansão). #86 `a42f9cd` foi integrada pela outra frente. #69 permanece draft; não é declarada totalmente preservada apenas por semelhança com #86, logo não foi fechada nem teve branch excluída.

Inventário por ancestralidade, atualizado após fetch explícito de todas as heads remotas. “Exclusivos” conta commits não alcançáveis de main; pode incluir trabalho squash-equivalente, portanto não basta para autorizar exclusão nem prova perda funcional. Nenhuma branch foi excluída. A branch de #86 não tem commits exclusivos, mas pertence à frente ativa de revisão: preservada até encerramento coordenado. Main/tags e branch da sessão protegidas. Só existem duas branches locais (main e a sessão), ambas preservadas.

| Branch remota | Commits exclusivos vs main | Decisão |
|---|---:|---|
| `arena/6f149502-customer-conversations` | 0 | Ancestral da main; frente ativa de revisão |
| `arena/a542c8de-customer-conversations` | 200 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `arena/c18c7c5f-customer-conversations` | 164 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `arena/c247ac84-customer-conversations` | 2 | Sessão atual / PR #87 |
| `arena/d22e72ab-customer-conversations` | 132 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `arena/da5e2f76-customer-conversations` | 4 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `chore/77-remove-decorative-avatar-status-dot` | 123 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `docs/whatsapp-readonly-privacy` | 12 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `feat/62-outbound-media-and-audio` | 220 | Draft #69; preservação integral ainda não comprovada |
| `feat/63-whatsapp-profile-avatars` | 127 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `feat/63-whatsapp-profile-avatars-mainline` | 126 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `feat/chat-list-customer-names-avatars` | 112 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `feat/multi-whatsapp-accounts-and-conversations-features` | 173 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/0028-tenant-scoped-send-and-docs` | 99 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/align-profile-migration-history` | 118 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/align-profile-migration-history-v2` | 120 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/clean-ui-and-group-broadcast-inbox` | 154 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/pairing-new-numbers` | 163 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/scroll-and-outbound-origin` | 168 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/tenant-guard-connection-reset-delete` | 167 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `fix/whatsapp-session-reset-ui` | 121 | Preservada: commits exclusivos; auditoria de equivalência pendente |
| `main` | 0 | Protegida |

### Bloqueios e trabalho não declarado concluído

1. Review cruzado completo da #87, especialmente WAL/key lifecycle, shutdown/concurrency e claims. Nenhuma aprovação foi inventada.
2. Monitoramento de volume/backlog e retenção/limpeza de recibos sem reabrir janela de duplicação; isto ainda não é uma plataforma de filas multi-réplica.
3. Atribuição dos 24 erros reais e smoke pós-merge com acesso observacional autorizado; sem isso não há encerramento factual do incidente de produção.
4. Reconciliação exaustiva do trabalho exclusivo de #69 antes de fechamento/exclusão. Esta etapa não foi substituída por um merge automático.
5. Histórico além das páginas disponibilizadas por WhatsApp e claims interrompidas antes de confirmação exigem análise humana; não há garantia de restauração total retroativa.

A revisão realizada cobre as superfícies alteradas e as suítes de segurança/tenancy existentes; não equivale a certificação de segurança irrestrita de todo o projeto.

### Revisão adicional de preflight

Detectado e corrigido após o checkpoint d9f8793: uma falha comprovadamente anterior a `socket.sendMessage` (por exemplo, claim de forwarding de 0033 inexistente) não deve conservar o recibo local como envio ambíguo. O runtime agora observa o limite exato da invocação e só remove a claim local quando esse limite não foi alcançado. Após invocação, qualquer erro continua bloqueando reenvio. Regressão sintética passou; serviço agora **196 testes**. Leitura direta de recibo corrompido também degrada a saúde, não apenas o replay da fila. Consultar CI do HEAD final para esta revisão.
