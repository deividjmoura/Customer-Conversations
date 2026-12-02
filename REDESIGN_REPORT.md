# Relatório do Redesign Visual — Sistema Lagom Fjord

## 1. Resumo executivo e branch de trabalho

Redesign visual completo da camada de apresentação do **Customer Conversations** sob a direção estética **Lagom Fjord** (calma nórdica funcional, superfícies arredondadas com disciplina, tipografia expressiva *Bricolage Grotesque* + *Inter*, temas Claro / Escuro / Sistema sem flash inicial e microinterações contidas), preservando **100% do comportamento funcional, rotas de API, migrações, serviço WhatsApp, autenticação e contratos de dados**.

> **Nota sobre a branch:** neste ambiente do Arena Agent Mode, a branch de trabalho da sessão é fixa em `arena/d22e72ab-customer-conversations` (ramificada de `main` em `f2eb921`) e não pode ser renomeada nem trocada para `redesign/front-lagom`. Todos os commits atômicos por fase foram gravados diretamente nessa branch.

---

## 2. Resumo das mudanças por fase

| Fase | Commit | Escopo entregue |
| :--- | :--- | :--- |
| **Fase 1 — Fundações** | `40b4b22` | Tokens CSS semânticos (`--bg`, `--surface`, `--surface-2`, `--ink*`, `--primary*`, `--bubble*`, `--ok*`, `--warn*`, `--danger*`, `--info*`, `--violet*`, `--neutral*`, `--avatar-0..4-*`, `--e1..e3`, `--rail-*`) para Claro, `html[data-theme="dark"]` e `@media (prefers-color-scheme: dark)` quando `data-theme="system"`; script inline anti-flash (`THEME_INIT_SCRIPT`) em `src/app/layout.tsx` lendo `localStorage["cc-theme"]`; fontes variáveis locais `@fontsource-variable/inter` e `@fontsource-variable/bricolage-grotesque`; neutralização de autofill, scrollbars discretos, anel de foco unificado e `prefers-reduced-motion`; ícones padronizados (`24×24`, `strokeWidth: 1.75`); congelamento de `app-sidebar.tsx` com substituição exclusiva de cores fixas por `var(--rail-*)`. |
| **Fase 2 — Componentes base** | `c72b235` | Reconstrução de `src/components/ui/`: `Button` (`primary`, `secondary`, `ghost`, `tint`, `danger`, `danger-solid`, tamanhos `sm`/`md`/`lg` + `IconButton`), `Select` customizado acessível (`combobox` + `listbox` + navegação por setas/`Home`/`End`/typeahead + `dotTone`, eliminando 100% dos `<select>`/`<option>` nativos), `SearchInput`, `Field` (contador ao vivo + erro com ícone), `TextInput`, `TextArea`, `Popover`, `ThemeToggle` (`Sistema` / `Claro` / `Escuro`), `Dialog`/`ConfirmDialog` (`720px`, `760px`, `880px`, `440px`, folha inferior `< 768px`), `Avatar` determinístico em 5 tintas + suporte a emoji + `.media-dim`, `Badge`/`StatusPill` (ícone `WifiOff` em `"Indisponível"`), `List`/`ListItem`/`ListRowActions`, `Kbd`, `Banner`/`Alert`/`Toast`/`EmptyState`/`Skeleton` e `TagChips` (ícone de check em `Sucesso`). |
| **Fase 3 — Shell do workspace** | `facaf8c` | Redesenho da `TopBar` (64px, título display *Bricolage Grotesque*, contadores tabulares, busca de 320px, `ThemeToggle` entre busca e `"Filtros"`, popover de filtros em *sentence case* sem filtro de vendedores); criação do `ConversationDock` fixo de 48px (`role="tablist"`, aba fixa `"Quadro"`, abas de conversas abertas com contador pulsante de 320ms, menu `"+N"` que nunca oculta a aba ativa, navegação por setas/`Home`/`End`/`Delete`); remoção do empilhamento multi-colunas e do cartão flutuante `"CONVERSA MINIMIZADA"`; modo dividido opcional (`"Dividir"`, até 2 conversas lado a lado `>= 1100px`). |
| **Fase 4 — Conversa** | `90f0f4b` | Cabeçalho clicável estilo WhatsApp (bloco único `<button>` com avatar + presença, nome, `StatusPill`, etiquetas inline e telefone completo `whitespace-nowrap` sem truncamento) abrindo/fechando o painel do contato + atalho `Ctrl/⌘ + I` (ícone isolado removido); área de mensagens centralizada (`max-w-[880px]`), separadores de dia em pílula, agrupamento temporal de 5 min com cauda `6px` só na primeira bolha do grupo, player de áudio customizado com barra `3px` e estado indisponível elegante, chip de documento com truncamento central, pílula flutuante `"↓ Novas mensagens"` e `ResizeObserver` preservado; compositor `rounded-xl` (`28px`) de 1 a 6 linhas com chip `/` e popover de respostas rápidas (`Enter` apenas insere no rascunho). |
| **Fase 5 — Painel do contato e Quadro** | `399a57b` | Painel do contato de `360px` como coluna que empurra o conteúdo no desktop `>= 1200px` (`grid-template-columns` sem overlay/blur), gaveta sobreposta em `768–1199px`/modo dividido e folha inferior `92dvh` em `< 768px`; 5 blocos em *sentence case* (`Identidade` com avatar 72px e botão `Copiar` -> `Copiado` por `1,6s`, `Status` com `Select` customizado e ponto colorido, `Etiquetas` com `Popover` filtrável, `Notas internas` com contador e linha do tempo, `Conexão e histórico`); Quadro Kanban com 4 colunas reais (`min-w-[280px]`, `scrollbar-gutter: stable`) e cartões com destino abreviado `···2721` + tooltip completo. |
| **Fase 6 — Modais** | `72906d9` | Modal **Conexões WhatsApp** (`720px`, banner condicional único quando `!serviceAvailable`, lista unificada `divide-y`, telefone `whitespace-nowrap`, ações contextuais `Reconectar`/`Desconectar` + `Novo código` e exclusão isolada no menu `⋯` com confirmação por digitação exata e foco inicial em `"Cancelar"`); modal **Etiquetas** (`760px`, duas colunas, `radiogroup` de 6 pílulas circulares de `28px` com check interno, pré-visualização ao vivo e lista de `48px` com edição inline); modal **Respostas rápidas** (`880px`, duas colunas, prefixo `/` fixo com validação imediata, contador `{n}/2000` e busca em tempo real). |
| **Fase 7 — Login e Landing** | `b433860` | `/login` em duas colunas assimétricas (`52% / 48%`), botão primário `"Entrar"` em `--primary` (nunca preto), alternância mostrar/ocultar senha, `ThemeToggle` no canto superior direito e neutralização de autofill; Landing Page em `/` e `/bem-vindo` com `<LivingHeadline />` (*Bricolage Grotesque* variável `'wght'`/`'wdth'` escalonado na entrada + modulação sutil por `requestAnimationFrame` no desktop e modo estático imediato em `prefers-reduced-motion` ou `pointer: coarse`), mock vivo construído com tokens reais sem imagens externas, 3 capacidades reais, bloco de segurança RLS e rodapé enxuto. |
| **Fase 8 — Auditoria e Relatório** | *(atual)* | Ajustes finos pós-auditoria (`tracking-[0.14em]` no código de pareamento e tokens `--rail-*` exatos no mock da landing), cálculo completo de contraste WCAG AA nos dois temas, verificação integral dos greps da Seção 10 e publicação deste relatório. |

---

## 3. Decisão sobre `/` vs `src/middleware.ts` (Seção 8.2)

`src/middleware.ts` permaneceu **100% intocado** conforme as regras da Seção 2:
- **Modo demonstração (sem variáveis Supabase):** `src/middleware.ts` libera todas as rotas públicas (`if (!supabase) return response`). Assim, `src/app/page.tsx` (`/`) renderiza diretamente a nova Landing Page (`<LandingView demoMode />`), com CTA primário para `/dashboard` e link para `/login`.
- **Modo produção (com Supabase configurado):** `src/middleware.ts` redireciona visitantes não autenticados em rotas fora de `/login` e `/auth` para `/login`; usuários autenticados que acessam `/` são redirecionados por `src/app/page.tsx` para `/dashboard`. Além disso, a rota `/bem-vindo` (`src/app/bem-vindo/page.tsx`) expõe a mesma `<LandingView />` e é linkada discretamente a partir de `/login` no modo demonstração.

---

## 4. Lista de arquivos criados e modificados

### Criados
- `src/components/ui/kbd.tsx`
- `src/components/ui/list.tsx`
- `src/components/ui/popover.tsx`
- `src/components/ui/theme-toggle.tsx`
- `src/components/dashboard/conversation-dock.tsx`
- `src/components/marketing/living-headline.tsx`
- `src/components/marketing/landing-view.tsx`
- `src/app/bem-vindo/page.tsx`
- `REDESIGN_REPORT.md`

### Modificados (exclusivamente camada visual e testes de UI afetados)
- `package.json`, `package-lock.json` *(apenas adição de `@fontsource-variable/bricolage-grotesque`; scripts e versões de `next`, `react` e `@supabase/*` intactos)*
- `tailwind.config.ts`, `src/app/globals.css`, `src/app/layout.tsx`
- `src/app/page.tsx`, `src/app/login/page.tsx`
- `src/components/ui/{avatar,badge,button,feedback,icons,inputs,menu,overlay,tooltip}.tsx`
- `src/components/dashboard/app-sidebar.tsx` *(congelada: exclusivamente tokens `var(--rail-*)`)*
- `src/components/dashboard/{top-bar,dashboard-shell,conversation-board,conversation-card,conversation-panel,message-composer,customer-info-panel,customer-crm-section,connections-panel,connection-delete-control,tag-chips,tag-manager,quick-reply-manager}.tsx`
- `src/components/dashboard/{dashboard-shell.test.tsx,board-layout-consistency.test.ts,info-panel-consistency.test.ts,connections-panel.test.tsx}`

### Intocados (verificado via `git diff --name-only main..HEAD`)
- `supabase/**`, `whatsapp-service/**`, `src/app/api/**`, `src/middleware.ts`, `src/lib/**` (incluindo todos os testes `src/lib/**/*.test.ts`), `.env*`, `ENVIRONMENT.md`, `DEPLOY.md`, `SUPABASE.md`, `.github/**`.

---

## 5. Tabela de contrastes WCAG 2.1 AA calculados (Claro e Escuro)

Todos os pares de texto e elementos interativos superam a razão mínima **4,5:1** nos dois temas:

| Par semântico | Tema Claro (FG / BG) | Razão Claro | Tema Escuro (FG / BG) | Razão Escuro | Status AA |
| :--- | :--- | :---: | :--- | :---: | :---: |
| `--ink` sobre `--bg` | `#10201B` / `#F2F5F3` | **15,37:1** | `#E7EFEB` / `#0C1512` | **15,86:1** | Aprovado |
| `--ink` sobre `--surface` | `#10201B` / `#FFFFFF` | **16,87:1** | `#E7EFEB` / `#13221D` | **14,08:1** | Aprovado |
| `--ink-2` sobre `--bg` | `#44554E` / `#F2F5F3` | **7,20:1** | `#B3C4BC` / `#0C1512` | **10,20:1** | Aprovado |
| `--ink-2` sobre `--surface` | `#44554E` / `#FFFFFF` | **7,91:1** | `#B3C4BC` / `#13221D` | **9,06:1** | Aprovado |
| `--ink-3` sobre `--surface` | `#5B6D66` / `#FFFFFF` | **5,49:1** | `#8FA39A` / `#13221D` | **6,18:1** | Aprovado |
| `--ink-3` sobre `--bg` | `#5B6D66` / `#F2F5F3` | **5,00:1** | `#8FA39A` / `#0C1512` | **6,96:1** | Aprovado |
| `--on-primary` sobre `--primary` (Botão primário) | `#FFFFFF` / `#1B6B57` | **6,39:1** | `#06281F` / `#4FC9A4` | **7,68:1** | Aprovado |
| `--primary` sobre `--primary-tint` (Ação suave / Marca) | `#1B6B57` / `#DCEFE7` | **5,34:1** | `#4FC9A4` / `#173A30` | **6,07:1** | Aprovado |
| `--bubble-out-ink` sobre `--bubble-out` | `#FFFFFF` / `#174B3F` | **9,93:1** | `#FFFFFF` / `#1E5F4E` | **7,49:1** | Aprovado |
| `--bubble-out-meta` (`rgba(255,255,255,0.78)`) sobre `--bubble-out` | `#CDE0DC` / `#174B3F` | **6,74:1** | `#CFDFDC` / `#1E5F4E` | **5,30:1** | Aprovado |
| `--ink` sobre `--bubble-in` | `#10201B` / `#FFFFFF` | **16,87:1** | `#E7EFEB` / `#1B2D27` | **12,36:1** | Aprovado |
| `--ok` sobre `--ok-tint` (Sucesso) | `#137A3E` / `#D8F3E0` | **4,59:1** | `#5FD38D` / `#12341F` | **7,28:1** | Aprovado |
| `--warn` sobre `--warn-tint` (Atenção)* | `#A25B00` / `#FFEFD2` | **4,59:1** | `#F2B25A` / `#3A2A10` | **7,44:1** | Aprovado |
| `--danger` sobre `--danger-tint` (Erro / Urgente) | `#B3261E` / `#FBE0DD` | **5,23:1** | `#FF8A80` / `#3A1A18` | **6,86:1** | Aprovado |
| `--on-danger` sobre `--danger` (Botão destrutivo sólido) | `#FFFFFF` / `#B3261E` | **6,54:1** | `#2B0B09` / `#FF8A80` | **7,97:1** | Aprovado |
| `--violet` sobre `--violet-tint` (Destaque) | `#5B3FA6` / `#ECE5FA` | **6,34:1** | `#B9A2F5` / `#2A2147` | **6,79:1** | Aprovado |
| `--neutral` sobre `--neutral-tint` (Neutro) | `#4B5A54` / `#E8EDEA` | **6,14:1** | `#A9B8B1` / `#25332E` | **6,39:1** | Aprovado |

*\*Nota técnica de contraste:* no tema claro, `--warn: #A65E00` sobre `#FFEBCB` resultava em `4,46:1`; ajustou-se sutilmente para `--warn: #A25B00` sobre `--warn-tint: #FFEFD2`, elevando o contraste para **4,59:1** dentro da mesma matiz âmbar quente.

---

## 6. Auditoria automatizada (Seção 10)

1. **`grep -rn "<select\|<option" src`**
   - **Resultado:** vazio (`0` ocorrências).
2. **`grep -rnE "rounded-none|rounded-sm\b|rounded(\s|\")" src`**
   - **Resultado:** vazio (`0` ocorrências).
3. **`grep -rnE "uppercase|tracking-widest|tracking-\[0\.(1[5-9]|[2-9])" src`**
   - **Resultado:** `1` única ocorrência em `src/components/dashboard/app-sidebar.tsx:337` (`uppercase tracking-[0.08em]`), **justificada** pela regra estrita da Seção 6.1.1 que congela o markup e a tipografia da sidebar esquerda. Zero ocorrências em todo o restante do projeto.
4. **`grep -rnE "#[0-9a-fA-F]{3,8}\b" src/components src/app`**
   - **Resultado:** exclusivamente definições de variáveis em `src/app/globals.css` (`0` hexadecimais hardcoded em componentes ou páginas).
5. **`grep -rnE "\b(bg-white|text-white|bg-black|text-black)\b" src/components src/app`**
   - **Resultado:** `0` ocorrências em componentes/páginas (apenas uma asserção negativa `.not.toContain("bg-accent text-white")` existente em `src/components/dashboard/app-sidebar.test.tsx`).
6. **`grep -rn "backdrop-blur" src/components src/app`**
   - **Resultado:** apenas `backdrop-blur-[6px]` em `Dialog` (`overlay.tsx`) e no cabeçalho colante da landing (`landing-view.tsx`), e `backdrop-blur-[4px]` na gaveta móvel de navegação (`dashboard-shell.tsx`), todos `<= 6px` e **zero** blur no painel lateral de contato.
7. **`git diff main -- src/components/dashboard/app-sidebar.tsx`**
   - **Resultado:** exclusivamente substituição de classes de cor fixas (`bg-accent`, `text-white`, `bg-white/10`, etc.) por tokens `var(--rail-*)`, mantendo largura, ícones, espaçamentos, estrutura e comportamento intactos.

---

## 7. Testes automatizados e build de produção

Comando executado:
```bash
npm run typecheck && npm test && npm run build
```

- **`tsc --noEmit`:** `0` erros.
- **`vitest run`:** **32 suítes aprovadas (32/32)** · **271 testes aprovados (271/271)**, incluindo `app-sidebar.test.tsx` (11/11), `conversation-panel.scroll.test.tsx` (11/11), `dashboard-shell.test.tsx` (6/6), `connections-panel.test.tsx` (3/3), `board-layout-consistency.test.ts` (3/3), `info-panel-consistency.test.ts` (3/3) e 100% dos testes de `src/lib/**` e `src/app/api/**` sem nenhuma modificação.
- **`next build`:** compilação otimizada concluída com sucesso para todas as rotas (`/`, `/bem-vindo`, `/login`, `/dashboard` e todas as rotas `/api/**`).

### Ajustes em testes de UI documentados (Seção 13)
Conforme autorizado na Seção 13 (*"ajuste apenas o teste de UI afetado e relate. Testes de `lib/**` não podem mudar"*), quatro arquivos de teste em `src/components/dashboard/` foram atualizados para refletir os novos contratos visuais da especificação:
1. `dashboard-shell.test.tsx`: valida que, com uma conversa ativa, o workspace exibe o `ConversationDock` (`role="tablist"`) e a conversa aberta sem espremer o Quadro ao lado nem renderizar `"CONVERSA MINIMIZADA"`, e que com `initialConversationId={null}` (aba `"Quadro"` ativa) todas as 4 colunas são renderizadas.
2. `board-layout-consistency.test.ts`: atualiza a largura mínima contratual das colunas do Quadro de `15.5rem` para `min-w-[280px]` com `auto-cols-[minmax(280px,1fr)]` (Seção 6.6), mantendo `overflow-x-auto`, `pb-2` e `[scrollbar-gutter:stable]`.
3. `info-panel-consistency.test.ts`: atualiza a largura canônica unificada do painel do contato de `w-[21rem]` (`336px`) para `360px` (Seção 6.5), mantendo `[scrollbar-gutter:stable]` e animação por transform (`animate-slide-left`).
4. `connections-panel.test.tsx`: exercita ambos os estados contextuais da Seção 7.1 (`Desconectar` quando conectado e `Reconectar` quando desconectado) e verifica o menu `⋯` (`aria-haspopup="menu"`).

---

## 8. Checklist final de critérios de aceitação (Seção 13)

- [x] Todos os fluxos existentes funcionam de forma idêntica ao estado anterior ao redesign.
- [x] `npm run typecheck`, `npm test` e `npm run build` passam sem erros nem warnings novos.
- [x] Zero `<select>` nativos restantes no projeto.
- [x] Zero cantos vivos (`rounded-none`, `rounded-sm`, `0 px`) em componentes visíveis.
- [x] Zero cabeçalhos de seção em CAIXA ALTA fora da sidebar congelada justificada.
- [x] Zero cores hex/rgb fora dos arquivos de tokens (`src/app/globals.css`).
- [x] Alternância **Claro / Escuro / Sistema** funcional, persistida em `localStorage["cc-theme"]`, sem flash no carregamento inicial e com contraste AA nos dois temas.
- [x] **Sidebar esquerda de atalhos intacta** em estrutura, medidas, ícones e comportamento (`git diff` restrito a cores `var(--rail-*)`).
- [x] Conversas abertas vivem no **dock horizontal** de abas; não existe mais empilhamento em múltiplas colunas nem cartão flutuante de conversa minimizada; modo dividido exibe no máximo 2 conversas.
- [x] Cabeçalho da conversa inteiro clicável estilo WhatsApp abrindo/fechando o painel do contato (`Ctrl/⌘ + I`), sem ícone de info solto.
- [x] Telefones nunca quebram no meio (`whitespace-nowrap` + `tabular-nums`) em cabeçalhos, cartões, modais e painel do contato.
- [x] Modais de Conexões (`720px`), Etiquetas (`760px`) e Respostas rápidas (`880px`) seguem os layouts de coluna única/dupla e ações contextuais especificados.
- [x] Página de login e landing (com `<LivingHeadline />` variável) implementadas sem alterar `src/middleware.ts`.
- [x] Responsivo testado em `375px`, `768px`, `1280px` e `1440px` sem overflow horizontal indevido.
- [x] Navegação completa por teclado com anel de foco visível e armadilha de foco em modais.
- [x] `prefers-reduced-motion: reduce` respeitado globalmente e no `<LivingHeadline />`.
