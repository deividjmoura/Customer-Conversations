# Fechamento coordenado — três agentes

Data: 2026-12-03. Base remota verificada: main `8153ac4` (PR #87 integrada).

## Objetivo e limite de encerramento

Auditar as superfícies do produto, corrigir problemas reproduzíveis, preservar trabalho útil nas branches e integrar somente entregas revisadas, sem conflitos e com CI verde no SHA final. Não prometer ausência absoluta de bugs. Evidência de testes locais, CI, deploy e funcionamento real em produção são coisas diferentes.

O usuário autorizou merge após testes aprovados e limpeza de branches que comprovadamente não entregam mais trabalho. A limpeza fica condicionada à preservação integral e à ausência de uso ativo. Não remover main, tags, branch de sessão ativa ou trabalho exclusivo não reconciliado. Respeitar também as restrições da sessão/ferramentas para operações Git.

## Frentes e donos

| Frente | Dono | Pode alterar | Deve revisar |
|---|---|---|---|
| A — backend, confiabilidade, integração e branches | Coordenador desta conversa | `whatsapp-service/**`, `src/app/api/**`, `src/lib/**`, `src/middleware.ts`, configurações/dependências/CI/scripts e documentação operacional | Persistência/WAL/recibos/outbox, APIs/CSRF/auth, mídia, logs, recuperação, concorrência/shutdown, dependências, todas as branches e PRs, integração e pós-merge |
| B — interface e experiência | Agente UI | `src/components/**`, páginas/layouts e estilos em `src/app/**` **exceto `api/**`**, testes de UI, `docs/auditoria-final-ui.md` | Desktop/mobile, dashboard/lista/kanban/chat/split, scroll/paginação visual, compositor, foco/teclado/a11y, mídia/modal/forward, login/landing, loading/erro/vazio, PR #89 e UI útil da #69/#88 |
| C — banco e segurança de dados | Agente DB | `supabase/**`, testes de contrato SQL (`src/migrations-contract.test.ts`), documentação SQL e `docs/auditoria-final-dados.md` | Migrations, RLS/grants/security definer/search_path, storage privado, autorização multi-tenant, idempotência/concorrência, histórico de migrations e preservação SQL de #69/#88; review independente das mudanças de A/B |

Arquivos compartilhados (`src/lib/types.ts`, contratos de API, scripts npm, workflow CI, `.env.example`, `SUPABASE.md`) ficam com A. B/C publicam a alteração necessária na #81 antes de editar fora da sua área. Review de leitura pode cobrir qualquer arquivo. Review não é autorização para duplicar implementação de outra frente.

## Estado inicial das PRs — não confundir com resultado final

- **#69** draft `feat/62-outbound-media-and-audio`: preservar. Comparar requisitos e implementações com #86/#87/main; sem concluir equivalência apenas por título/arquivos parecidos.
- **#88** `arena/da5e2f76-customer-conversations`: conflito com main, 23 commits exclusivos por ancestralidade no checkpoint. Inclui destinos coletivos, fila/outbox/identidade e migrations 0035–0037. Não mesclar em bloco antes de comparar com WAL/recibos de #87. A lidera runtime/APIs, C lidera SQL, B avalia UI. Ausência de checks não significa sucesso.
- **#89** `chore/composer-placeholder-and-shortcuts`: alteração pequena de UI, mergeable no checkpoint, CI pendente. B deve revisar e informar evidências; integração final por A.
- **#87** integrada; não recriar a correção de domínio duplicado. Verificar regressões e limites operacionais reais.

Inventário completo de heads/SHA/ancestralidade: `docs/inventario-branches-fechamento.json`. Contagem de commits exclusivos não prova diferença funcional (squash/rebase); tampouco autoriza exclusão.

## Regras comuns

1. Usar a branch atribuída à própria sessão. Nunca trocar/criar branch em nome de outra sessão; nunca sobrescrever mudanças locais. Confirmar branch/HEAD/status antes de agir.
2. Ler main atual, PRs e a issue de coordenação **#81**. Publicar escopo e arquivos reservados e pedir confirmação antes de sobrepor trabalho ativo.
3. Corrigir bugs com reprodução e testes de regressão; separar falha comprovada, hipótese e limitação não verificada. Não fazer redesign amplo sem necessidade.
4. Sem envio WhatsApp real, pareamento/desconexão/reset, exclusão de credenciais, clientes/dados reais de teste, alteração de env/segredos, SQL de produção ou deploy manual.
5. Nunca registrar conteúdo, números completos, tokens, chaves, sessões criptográficas ou corpos de erros sensíveis. Nunca remover RLS/validação para fazer testes passarem.
6. Não fazer merge, fechar PR/issue de outra frente ou excluir branches independentemente. Entregar PR + SHA + evidências e revisão para o coordenador. A integração final será serializada.
7. Mudança que exige migration nova deve declarar compatibilidade com o banco ainda sem ela e comportamento fail-closed. Não afirmar qual schema está realmente em produção sem evidência observacional.

## Gates de integração

- Evidência reproduzível do problema e regressão correspondente.
- Revisão das alterações e preservação dos requisitos antigos; conflitos resolvidos conscientemente, não por escolha genérica de ours/theirs.
- Lint, typecheck, frontend/API tests, serviço/integrations, build e audits; quando houver SQL, banco descartável com RLS/tenancy/anon/member/admin/service-role, idempotência, storage e reaplicação ordenada.
- Testes direcionados e globais após reconciliação. CI verde no SHA final, não em commit antigo. Sem pular testes para obter verde.
- Merge explícito somente depois desses gates. Observar CI/deploy pós-merge; status GitHub success não substitui smoke/logs reais. Registrar impedimentos de acesso.
- Limpar branch somente após demonstrar preservação (ancestralidade + PR/requisitos + comparação de patches/arquivos quando squash) e confirmar que não há sessão ativa usando-a. Caso incerto: preservar com motivo.

## Entrega de cada agente

Publicar na #81 e na PR: bugs e impacto, reprodução, arquivos/contratos alterados, testes executados e seus resultados exatos, SHA e CI, requisitos preservados das PRs anteriores, riscos/resíduos e dependências humanas. Não declarar produção corrigida sem observação real.

## Prompts copiáveis

### Agente B — UI/UX e acessibilidade

Você é responsável pela frente B do fechamento de `deividjmoura/Customer-Conversations`. Leia `docs/plano-fechamento-tres-agentes.md`, a main atual e a issue #81. Confirme branch/HEAD/status e use somente a branch atribuída à sua sessão. Publique na #81 seu escopo antes de editar e coordene com autores ativos.

Audite e CORRIJA problemas reais de interface em `src/components/**`, páginas/layouts/estilos de `src/app/**` exceto `api/**` e seus testes. Cubra dashboard, lista/kanban/chat/split, mobile/desktop, overflow, scroll/paginação visual, foco/teclado/a11y, compositor/respostas rápidas, mídia/ampliação/forwarding, login/landing e estados loading/erro/vazio. Preserve foco e expansão de mídia já entregues. Revise #89 e a UI útil de #69/#88; não duplique ou descarte trabalho sem comparar. Não altere runtime, API, SQL, tipos compartilhados, dependências ou CI sem reservar com o coordenador. Use navegador/screenshot se disponível; diga claramente quando uma validação for apenas jsdom ou inspeção de código.

Implemente regressões, rode testes direcionados, suite web, typecheck, lint e build aplicáveis. Entregue PR revisável, SHA, CI e `docs/auditoria-final-ui.md` com achados/correções/evidências/limites. Não invente aprovação nem resultado de testes. Não mergeie/exclua branches: o coordenador integra após review e CI verde. Sem WhatsApp real, dados de clientes, reset/auth/env/SQL de produção ou deploy manual. Conclusão e pedidos de contrato devem ser publicados na #81.

### Agente C — banco/RLS/migrations e revisão de dados

Você é responsável pela frente C do fechamento de `deividjmoura/Customer-Conversations`. Leia `docs/plano-fechamento-tres-agentes.md`, a main atual e a issue #81. Confirme branch/HEAD/status e use somente a branch da sua sessão. Publique na #81 o escopo e reserve migrations por NÚMERO + NOME antes de criar qualquer uma.

Audite e CORRIJA problemas comprovados em `supabase/**`, testes de contrato SQL e documentação SQL. Revise RLS/grants/security definer/search_path, autenticação/papéis e isolamento organizacional, contatos/conversas/mensagens, grupos/broadcast, storage/MIME/assinatura/caminhos privados, idempotência, concorrência e integridade/reaplicação ordenada de migrations. Compare todo o SQL relevante da draft #69 e da #88 (0035–0037) com main/#86/#87; preserve trabalho útil e não introduza duas autoridades incompatíveis de outbox/WAL. Coordene contratos com a frente A; não altere runtime/APIs/UI/config/CI por conta própria.

Execute tudo em PostgreSQL DESCARTÁVEL: migrations completas, reaplicação suportada, RLS com dois tenants e anon/member/admin/service-role, tentativas cross-tenant, idempotência/concorrência e storage. Cubra schema anterior às migrations novas e erros fail-closed; não assuma qual schema está em produção. Revise independentemente as evidências das outras frentes e reporte falhas concretas ao dono.

Entregue PR revisável, SHA, CI e `docs/auditoria-final-dados.md` com reprodução, correções, matriz de requisitos preservados de #69/#88, resultados exatos e bloqueios. Não mergeie/feche/exclua branches sozinho. Nunca aplicar SQL em produção, acessar clientes reais para testes, desabilitar RLS/validações, alterar segredos/env/sessões ou executar deploy manual. Publique resultado na #81.

## Análise de branches (checkpoint 8153ac4)

Método: `git diff --name-only origin/main <branch>` para cada head remoto. Resultado: **nenhuma branch é idêntica a main em zero arquivos** — todas carregam trabalho único não integrado. Motivo: todas as PRs anteriores foram squash-merged, reescrevendo o histórico, de modo que nenhuma branch antiga é ancestral direto de main por patch-id.

Conclusão operacional: **nenhuma branch é comprovadamente obsoleta**; excluir qualquer uma perderia trabalho exclusivo. Preservar todas. Candidatas a revisão humana por nome (possíveis duplicatas/abandonadas, mas com conteúdo ainda fora de main):
- `fix/align-profile-migration-history` vs `fix/align-profile-migration-history-v2`
- `feat/63-whatsapp-profile-avatars` vs `feat/63-whatsapp-profile-avatars-mainline`
- `arena/*` (sessões de outros agentes; algumas ainda em uso para revisão cruzada)
- `feat/62-outbound-media-and-audio` (#69, draft — preservar até reconciliar requisitos)

Não excluir sem confirmação do usuário após revisão de conteúdo.

## Plano de integração das PRs abertas

- **#87** integrada (8153ac4). Não recriar a correção de domínio duplicado.
- **#89** `chore/composer-placeholder-and-shortcuts`: UI pequena, CI 3/3 verde (47032469859). **Já MERGED** → main 6394bbf.
- **#88** `arena/da5e2f76`: **CONFLICTING / sem ancestral comum** com main atual (o merge de main antigo foi rebaseado). Carrega arquitetura concorrente (outbox + ingestion-queue + migrations 0035–0037) que sobrepõe WAL/recibos da #87, **além de trabalho único: envio tipado para grupos/listas de transmissão**. Não é mergeável por `git merge` e não deve ser integrado em bloco (duas autoridades incompatíveis de outbox/WAL). Estratégia segura: **portar o envio tipado grupo/broadcast sobre a arquitetura WAL/recibos da #87** (A lidera runtime/API/rota; C lidera a RPC/migration de destino) e **não trazer outbox/ingestion-queue**. Preservar a branch até o porto concluído e verde.
- **#69** draft: preservar; comparar requisitos/SQL com main/#86/#87 antes de qualquer fechamento.

## Conclusão Front A (esta sessão)

- **Correção de disco**: `outboundReceipts` (recibos duráveis locais de envio) não eram podados após persistência → cada envio deixava um `.wal` em `.outbound` para sempre (vazamento de disco ilimitado). Corrigido: `ingestion-journal.js` `read(id,{silent})` + `prune(predicate)`; `multi-session-runtime.js` `gcOutboundReceipts({graceMs})` com timer de 15 min em `init()` e limpeza em `shutdown()`. Somente receipts `state=persisted` e mais velhos que `graceMs` são removidos (o row do DB é autoritário); sending/ambíguos nunca podados. Regressões: journal 7/7, runtime 66/66, serviço 199/199, lint/typecheck/build verdes. **Commit e6d8d44 enviado**.
- **Envio tipado grupo/broadcast (porto da #88)**: a capacidade única de envio para grupos e listas de transmissão foi portada sobre a arquitetura WAL/recibos da #87, **sem importar o outbox/ingestion-queue concorrente**. `multi-session-helpers.js`: `SEND_TARGET_TYPES`, `classifyJid`, `chatTypeForJid`, `normalizeSendTarget` (individual | group | broadcast; rejeita `status@broadcast` e tipo/JID incoerentes). `sendText`/`sendMedia` aceitam destino tipado; hashes de recibo e de request de mídia usam o JID canônico para todos os tipos (idempotência nunca depende de telefone); `conversationPhone` é null para grupo/broadcast. `http-app` passa `body.target`. Regressões: helpers 19/19, runtime 67/67 (envio grupo/broadcast + retry idempotente), serviço 203/203, web 369/369, lint/typecheck/build verdes. **Commit 3b07c07 enviado**.
- **#88**: decisão registrada acima; o porto do envio grupo/broadcast está concluído no runtime. O que resta de #88 para fechamento: a RPC `send_outbound_target` + migration de destino (C lidera SQL) para a rota resolver o JID canônico, e a UI (B). Não forçar merge da branch #88.

## Baseline executada nesta rodada (antes das correções novas)

Main8153ac4: instalação limpa raiz/serviço; lint e typecheck passaram; frontend/API369/369 (50 arquivos); serviço196/196; build produção passou; npm audit raiz/serviço zero vulnerabilidades conhecidas. Estes são testes de baseline, não encerramento da auditoria. Banco descartável não reexecutado nesta rodada ainda (o CI anterior tem evidências próprias). #89 concluiu3/3 CI verde47032469859, mas ainda depende de revisão funcional/preservação antes de integração. #88 segue com conflito; não foi integrada. Inventariadas23 branches remotas reais, sem exclusões.
