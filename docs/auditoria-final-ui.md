# Auditoria final — Frente B: UI/UX e acessibilidade

**Branch:** `arena/6f149502-customer-conversations` (base `main` @ `6394bbf`, PR #89)
**Data:** 2026-12-03
**Escopo:** `src/components/**`, `src/app/**` (exceto `src/app/api/**`) e seus testes + este documento. Nada de `whatsapp-service/**`, `src/app/api/**`, `supabase/**`, `src/lib/**`, `src/middleware.ts`, dependências ou CI.
**Integração durante a auditoria:** o `main` avançou para `52ccb51` (encaminhamento multi-destinatário, issue #90) no meio do trabalho; o merge foi resolvido preservando **as duas frentes** — cabeçalho compacto do chat e rodapé multi-destinatário do lado do `main`, fallback de nome vazio e correções de acessibilidade do lado da Frente B. Suíte integrada: 59 arquivos / 412 testes.
**Coordenação:** escopo reservado no Issue #81 (comentário `7367771860`) **antes** de qualquer edição; conclusões publicadas no mesmo issue.
**Método de verificação:** leitura linha a linha + testes `jsdom`/SSR (Vitest) + build de produção. **Não há navegador real nesta sandbox** (nenhum binário Chromium/Firefox/Playwright instalado) — portanto nenhuma validação por screenshot foi feita; onde este documento diz "jsdom" ou "SSR/estático", é exatamente isso, e as validações visuais (clipamentos, larguras, animações) são inferências de código a serem confirmadas em revisão com navegador.

**Resultado:** **11 problemas reais corrigidos**, **9 novos arquivos de teste** + 2 suítes existentes estendidas, `lint`/`typecheck`/`test` (59 arquivos, **410 testes**, era 50/371) e `next build` **100% verdes**. Compositor `#85` (autofocus + expansão de mídia) e estado do `#89` preservados e re-travados por teste.

---

## 1. Baseline e comparação #89 × #69 × #88 (matriz de UI)

| Fonte | O que foi adotado | O que NÃO foi duplicado/descartado |
|---|---|---|
| **PR #89** (`6394bbf`, já em `main`) | Placeholder curto `"Sua mensagem..."` sem anexo; `"Adicione uma legenda opcional..."` com anexo; sem botão dedicado de `/`; `/` digitado continua abrindo respostas rápidas; autofocus `#85` preservado. | Nada descartado. O mock do hero da landing ainda mostrava o estado **pré-#89** (`<Kbd>/</Kbd>` + "Escreva uma mensagem... use / para respostas rápidas") — **alinhado ao #89** nesta auditoria (sem teste quebrado: `design.test.ts` não faz asserção sobre `landing-view.tsx`). |
| **Draft PR #69** (`feat/62-outbound-media-and-audio`) | `main` já é **superconjunto estrito** da UI de `#69`. O único valor adicional era **cobertura de teste** do caminho de `document` de entrada (fetch de URL assinada por `AttachmentCard`) — **adicionada aqui** em `conversation-panel.media.test.tsx` (2 testes: URL assinada + download habilitado; `202` pendente mostra "preparando" sem link quebrado). | Nenhum arquivo de `#69` aplicado; nenhuma alteração de backend/rotas (`src/app/api/**` intocado). |
| **PR #88** (`arena/da5e2f76-customer-conversations`) | O **fallback de nome vazio** foi adotado com contrato corrigido: `customer_name` → `chat_name` → `prettyPhone(customer_phone)` → rótulo por tipo de chat → `"Contato sem nome"` (helper novo `src/components/dashboard/display-name.ts`). `#88` errava ao cair para `connection_phone`, que não identifica o contato — isso **não** foi adotado. | O desbloqueio de envio em `group`/`broadcast` e o caminho de `pendingSync` (`202` outbox) dependem das migrations `0035`–`0037` de `#88` — **não desbloqueados**; nota de contrato publicada no #81 para a Frente A decidir a integração. |

Contratos preservados e re-verificados: `board-layout-consistency.test.ts` (min 280px, `minmax(280px,1fr)`, `pb-3`, `scrollbar-gutter`), `info-panel-consistency.test.ts` (360px canônico, gaveta só transform/opacity), `expandable-media.test.tsx` (lightbox, foco, offsetParent), `conversation-panel.scroll.test.tsx` (reancoragem C1/C3, foco C2, `/` sem botão dedicado), `dashboard-shell.test.tsx` (SSR do workspace + LoginPage).

---

## 2. Achados e correções (por arquivo)

### 2.1 Empilhamento de modais — `src/components/ui/overlay.tsx` + novo `src/components/ui/overlay-layers.ts`
**Bug real confirmado por código:** `TagManager`, `QuickReplyManager`, `ConnectionResetControl` e `ConnectionDeleteControl` abrem um segundo `Dialog`/`ConfirmDialog` sobre um `Dialog` já aberto. Cada diálogo registrava o próprio `keydown` em captura na ordem de montagem: **Escape fechava o modal externo primeiro** (e, por `stopPropagation` não bloquear listeners do mesmo nó, ambos fechavam juntos); **Tab prendia o foco no modal externo** (vazando para ele a partir do interno); **o `body.style.overflow` era restaurado pelo fechamento do interno** enquanto o externo ainda estava na tela.

**Correção:** pilha global de camadas (`overlay-layers.ts`) com **um único** listener de captura: só o **topo** responde a Escape (com `preventDefault` + `stopImmediatePropagation`, sem vazar para gavetas/shell) e só o diálogo do topo prende o Tab; `overflow` do body é salvo/restaurado por **contagem de diálogos** (0→1 trava, 1→0 libera). Bônus: `Select`/`DropdownMenu`/`Popover` abertos **dentro** de um diálogo agora fecham primeiro no Escape (o popover registra a camada acima do diálogo), e `event.defaultPrevented` é respeitado pelo manager.
**Reprodução/teste:** `overlay-stack.test.tsx` (jsdom, 5 testes) — Escape fecha só o topo e o body só libera quando a pilha esvazia; foco volta ao diálogo externo; Tab preso no topo; popover-aberto-em-diálogo fecha antes do diálogo; listener de gaveta em borbulha não é chamado.

### 2.2 Popover: clipping, overflow mobile e toque — `src/components/ui/popover.tsx` + consumidores
**Bugs reais confirmados por código:**
- `overflow-hidden` no painel **cortava** o listbox do `Select` aninhado (Filtros do TopBar: "Número WhatsApp" e "Última atividade" abrem dentro do popover).
- Fora-do-painel só escutava `mousedown` — **o primeiro toque fora não fechava em telas táteis**.
- Escape não sinalizava consumo além de `stopPropagation` (fase de borbulha): o shell fechava `infoOpen`/`mobileNavOpen` em paralelo.

**Correção:** painel sem `overflow-hidden` (consumidores com listas longas mantêm o próprio `max-h` + `overflow-y-auto`: `Select` 280px, menu +N 80); `touchstart` (passivo) adicionado ao clique-fora; listener de Escape migrado para a pilha de camadas com `preventDefault`. Larguras fixas dos consumidores viram responsivas: `NotificationCenter` `w-[min(21.5rem,calc(100vw-1.5rem))]` (antes transbordava ~96px à esquerda em 360px), Filtros `w-[min(20rem,…)]`, menu +N `w-[min(16rem,…)]`.
**Reprodução/teste:** `popover.test.tsx` (jsdom, 4 testes) — fecha por mousedown **e** touchstart fora; não fecha por toque dentro do painel/gatilho; Escape consome o evento (`defaultPrevented`), devolve foco ao gatilho e **não** alcança listeners de borbulha; painel sem `overflow-hidden`. Limitação: as larguras responsivas são verificadas por classe (jsdom não tem layout); confirmar visualmente em 360px na revisão.

### 2.3 DropdownMenu e Select acessíveis — `src/components/ui/menu.tsx`, `src/components/ui/inputs.tsx`
**Bugs reais confirmados por código:**
- `DropdownMenu`: `triggerRef` nunca era anexado ao `IconButton` (foco de retorno caía num `querySelector` de sorte); `ArrowUp/ArrowDown` **paravam em itens `disabled`** (`.focus()` falha — cursor sumia no menu de exclusão de conexões); `Home`/`End` inexistentes; trigger customizado colocava `aria-expanded`/`aria-haspopup` num `<span>` (inválido) e o `onClick` original agora é **composto**, não substituído.
- `Select`: opções só tinham `onMouseDown` — **click puro (cursor virtual de leitores de tela) não selecionava**; `selectedIdx` caía em `options[0]` **mesmo desabilitada** (inclusive o valor inicial `internalValue`).

**Correção:** navegação por índices habilitados (abertura foca o primeiro habilitado; setas/Home/End pulam desabilitados); `triggerRef` anexado (React 19: `ref` como prop em `IconButton`); trigger customizado recebe ARIA + clique via `cloneElement`; `Select` ganha `onClick` nas opções (idempotente: após `mousedown` o painel fecha antes do click) e valor/índice inicial na **primeira opção habilitada**.
**Reprodução/teste:** `menu.test.tsx` (5 testes) e `select.test.tsx` (4 testes) — foco de retorno, salto de desabilitados, Home/End, ARIA no trigger customizado; `onClick` seleciona sem mousedown, click em desabilitada não seleciona, `aria-activedescendant` pula a opção 0 desabilitada.

### 2.4 Tokens, Escape do shell, abas mobile e nome vazio — `dashboard-shell.tsx`, `conversation-board.tsx`, `conversation-dock.tsx`, `conversation-card.tsx`, `conversation-panel.tsx`, `customer-info-panel.tsx`, `forward-message-dialog.tsx`
**Bugs reais confirmados por código/compilação de CSS:**
- `bg-success-tint` **não existe** no Lagom Fjord (`tailwind.config.ts` tem `success.DEFAULT/soft`; tint se chama `ok`): o cartão "WhatsApp conectado com sucesso!" renderizava **sem fundo**. → `bg-ok-tint` (classe `text-success` é válida e mantida). Travado em `dashboard-shell.tokens.test.ts` (estático).
- O listener global de Escape do shell fechava `infoOpen`/`mobileNavOpen` **mesmo quando um popover/Select/diálogo acima já consumia a tecla** → agora exige `!event.defaultPrevented` (e a pilha de camadas consome com `stopImmediatePropagation`).
- Abas segmentadas do quadro (<768px): `role="tablist"` **sem teclado** (sem roving `tabIndex`, sem setas/Home/End) e coluna ativa sem `role="tabpanel"`. → roving completo (`board-tab-*`/`board-panel-*`, `aria-controls`, foco por setas/Home/End em ciclo). `board-layout-consistency.test.ts` intacto e verde.
- Menu **+N** do dock vivia **dentro** do `role="tablist"` (propriedade ARIA inválida: menu button não é tab) e clipado pelo `overflow-x-auto`; abria com `align="left"` na borda direita (transbordava o viewport). → movido para fora do tablist (irmão, `shrink-0`), `align="right"`, largura responsiva, botão fechar de cada item virou `role="menuitem"`.
- `customer_name` vazio produzia rótulos quebrados ("Conversa com ", aba em branco, avatar sem iniciais) no cartão, dock, cabeçalho do chat, painel de informações e diálogo de encaminhamento. → `conversationDisplayName()` (contrato `#88` corrigido) aplicado em todos os pontos, incluindo busca do diálogo de encaminhamento (agora também indexa `chat_name`).
**Reprodução/teste:** `conversation-board.mobile-tabs.test.tsx` (4 testes jsdom), `conversation-dock.overflow.test.tsx` (2 testes jsdom), `conversation-display-name.test.tsx` (7 testes: helper + SSR do cartão e do dock), `dashboard-shell.tokens.test.ts` (2 estáticos).

### 2.5 Login e landing — `src/app/login/page.tsx`, `src/components/marketing/landing-view.tsx`
**Bugs reais confirmados por grep de `globals.css` e por compilação do Tailwind:**
- `var(--info-tint)` **não existe** (existem `--info`/`--info-soft` como tripletos RGB, incompatíveis com o gradiente radial hex de `--primary-tint`): o segundo radial da coluna institucional do login **não pintava**. → `var(--ok-tint)` (hex, com override dark). Travado por asserção de ausência no SSR.
- Abaixo de 1024px a `<aside>` é escondida **levando embora o único `<h1>`**; o cartão tinha só `<h2>Entrar na conta</h2>`. → manchete institucional virou `<p>` (copia de marketing) e "Entrar na conta" virou o `<h1>` único, visível em todos os breakpoints. Contratos do `LoginPage` no `dashboard-shell.test.tsx` preservados e estendidos (exatamente 1 `<h1>`).
- Landing (mobile estreito): linha de metadata do mock (`+55 … · Business · +55 …`) com `whitespace-nowrap` **sem `truncate`** estourava o viewport. → `truncate` adicionado. Mock do compositor alinhado ao `#89` (removido `<Kbd>/</Kbd>` + placeholder longo; agora "Sua mensagem..."; import morto de `Kbd` removido).
**Reprodução/teste:** `landing-view.test.tsx` (SSR, 2 testes) e `dashboard-shell.test.tsx` (bloco LoginPage estendido).

### 2.6 Respostas rápidas — `src/components/dashboard/message-composer.tsx`
Cobertura de acessibilidade: opções da listbox de `/` também selecionam por **click puro** (paridade com o `Select`; o caminho `mousedown` do C2 continua com `preventScroll` e segue travado pelo teste existente).

---

## 3. Evidência de verificação (o que é real e o que não é)

| Verificação | Tipo | Resultado |
|---|---|---|
| `npm run lint` | ESLint (correctness-only) | ✅ 0 erros |
| `npm run typecheck` (`tsc --noEmit`) | Semântica TS | ✅ 0 erros |
| `npm test` (Vitest) | **jsdom + SSR + estáticos** | ✅ **59 arquivos / 412 testes** (baseline era 50/371; +9 arquivos desta frente + testes do multi-destinatário `52ccb51` integrados, 0 falhas) |
| `npm run build` | `next build` produção | ✅ todas as rotas compiladas (login 2.87 kB, /dashboard 57.4 kB) |
| Navegador real / screenshots | **Não disponível nesta sandbox** | ⚠️ Nenhum binário Chromium/Firefox/Playwright no ambiente. Clipamentos de popover, larguras em 360px, gradientes e animações foram corrigidos por código e travados por classes/estrutura em jsdom — **devem ser confirmados visualmente** na revisão do PR. |
| Envio real de WhatsApp / pareamento / SQL / produção | **Não executado** | Nenhuma chamada real; nenhum dado de cliente acessado; nenhuma migration tocada. |

Novos arquivos de teste: `src/components/ui/{overlay-layers.ts,overlay-stack.test.tsx,popover.test.tsx,menu.test.tsx,select.test.tsx}`, `src/components/dashboard/{conversation-display-name.test.tsx,conversation-board.mobile-tabs.test.tsx,conversation-dock.overflow.test.tsx,dashboard-shell.tokens.test.ts}`, `src/components/marketing/landing-view.test.tsx`. Estendidos: `conversation-panel.media.test.tsx` (+2, `#69`), `conversation-panel.scroll.test.tsx` (+1, click puro em `/`), `dashboard-shell.test.tsx` (+1 bloco de heading/gradiente).

## 4. Limites e notas de contrato para o Issue #81

1. **Fila de backlog não corrigida (fora do custo/benefício desta frente):** popover absoluto não acompanha scroll/resize (comportamento pré-existente, aceito); altura do popover de Filtros em telas muito curtas (<460px) pode passar do fold sem scroll interno (horizontal corrigido; vertical é edge case raro).
2. **Contrato com `#88` (Frente C/A):** o fallback de exibição adotado (`customer_name → chat_name → telefone do contato → tipo`) precisa que o provedor de dados **popule `chat_name`** para grupos (hoje em demo é `null`). O desbloqueio de `onSendMessage`/`pendingSync` para `group`/`broadcast` continua travado na UI até as migrations `0035`–`0037` de `#88` entrarem — decisão com a Frente A.
3. **Contrato com Frente A:** `IconButton` agora aceita `ref` (React 19, prop encaminhada por spread até o `<button>` nativo) — sem mudança de comportamento para chamadas existentes; `Popover` sem `overflow-hidden` exige que novos consumidores com listas longas apliquem o próprio `max-h` + `overflow-y-auto` (padrão já usado por `Select` e menu +N).
4. **`#69`:** nenhum arquivo aplicado; apenas a cobertura de teste de `document` de entrada foi incorporada (item 1 da matriz). Se a Frente A integrar `#69`, esta branch não conflita (nenhum arquivo em comum além de testes, que já cobrem o comportamento em `main`).
