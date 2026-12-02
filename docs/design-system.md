# Design system — Customer Conversations

Documento de referência do redesign visual. Toda a interface do produto (dashboard, login e
áreas complementares) consome os tokens e componentes descritos aqui. A fonte da verdade é o
código: `src/app/globals.css` (variáveis CSS) e `tailwind.config.ts` (mapeamento Tailwind).

## 1. Princípios

1. **Discreto e denso na medida certa.** A tela principal é operacional: o espaço é usado para
   informação (conversas, contadores, etiquetas), não para decoração.
2. **Hierarquia antes de cor.** Nome → prévia → metadados. Cor forte só em micro-indicadores
   (não lidas, status de conexão, alerta).
3. **Um sistema de superfícies.** Fundo (canvas) → superfície (branco) → elevada (raised) →
   popover. Profundidade vem de borda sutil + sombra curta, nunca de sombra pesada.
4. **Consistência acima de variedade.** Mesmo raio, mesma altura de controle, mesma escala
   tipográfica em qualquer tela.

## 2. Cores

Triplas RGB em variáveis CSS, consumidas via Tailwind (`bg-accent/12` funciona porque as cores
são declaradas com `<alpha-value>`).

| Token | Hex | Uso |
| --- | --- | --- |
| `canvas` | `#f6f5f2` | fundo da aplicação (fora dos painéis) |
| `surface` | `#ffffff` | cartões, colunas, cabeçalho, painel de conversa |
| `raised` | `#fbfaf8` | sub-blocos, cabeçalho de coluna, faixas internas |
| `ink` | `#16211d` | texto primário |
| `ink-muted` | `#5a6661` | texto secundário |
| `ink-subtle` | `#68736e` | metadados, horários, legendas (contraste AA) |
| `ink-faint` | `#8f9893` | ícones decorativos e separadores |
| `line` | `#e8e6e1` | divisores e bordas de repouso |
| `line-strong` | `#d6d3cb` | bordas em hover/foco de campo |
| `accent` | `#125f4e` | ação primária, item ativo, não lidas |
| `accent-strong` | `#0c483b` | hover/pressed do primário |
| `accent-soft` | `#eaf4f0` | fundo suave de destaque e seleção |
| `accent-ring` | `#b7d8cd` | anel de foco |
| `success` | `#057a55` | conectado, resolvido |
| `warning` | `#b05808` | aguardando, atenção |
| `danger` | `#b42318` | erro, ação destrutiva |
| `info` | `#175cd3` | informação neutra |
| `sidebar` | `#121a17` | gaveta mobile, tooltips e overlays escuros (o rail desktop é transparente) |

Cada cor de estado possui uma variante `-soft` para fundos (ex.: `bg-warning-soft text-warning`).
Etiquetas usam a paleta `violet` com pares suaves fixos — nunca cor aleatória por render.

## 3. Tipografia

- Família única: **Inter** (variável, via `next/font/local`, arquivo woff2 em
  `@fontsource-variable/inter`). Sem segunda fonte, sem pesos decorativos.
- Pesos usados: 400 (corpo), 500 (controles e nomes), 600 (títulos e números de destaque).
- Escala: `text-2xs` 11px · `text-xs` 12px · `text-sm` 14px · `text-base` 16px ·
  `text-lg` 18px · `text-xl` 20px · `text-2xl` 24px · `text-3xl` 28px.
- Títulos usam `tracking-tight`; números de métrica usam `tabular-nums`.
- Rótulos de seção: utilitário `.eyebrow` (11px, caixa alta, `tracking-[0.14em]`,
  `text-ink-subtle`).

## 4. Espaçamento, raios, alturas

- Grade de espaçamento: 4px (Tailwind padrão). Padding de painel: 16–24px; gap entre painéis: 12px.
- Raios: `rounded-control` 10px (botões, inputs, chips) · `rounded-card` 14px (cartões,
  popovers) · `rounded-panel` 18px (painéis, modais).
- Alturas de controle: `sm` 32px · `md` 36px · `lg` 40px. Área mínima de toque em ícones: 36px.
- Larguras estruturais: sidebar (dock de ícones) 68px · coluna do Kanban 248–304px
  (encolhe até 15.5rem no desktop antes de rolar horizontalmente; mínimo fixo 19rem
  no tablet) · painel de conversa 480–560px · painel do cliente 352px.

## 5. Elevação

- `shadow-card`: repouso de cartão (sombra quase invisível, 1–3px).
- `shadow-raised`: hover de cartão e blocos flutuantes.
- `shadow-pop`: popovers, dropdowns e menus.
- `shadow-drawer`: gavetas laterais (direção da sombra).
- Nenhum elemento tem borda grossa + sombra forte ao mesmo tempo.

## 6. Estados

| Estado | Tratamento |
| --- | --- |
| hover | `bg-raised`/`bg-accent-soft`, borda `line-strong`; nunca muda layout |
| focus-visible | anel `2px` em `accent-ring` + offset 2px (`:focus-visible` global) |
| selecionado | fundo `accent-soft`, borda esquerda/realce `accent` |
| ativo (nav) | ícone em `accent` + ponto indicador discreto abaixo (`aria-current="page"`); nunca quadrado preenchido |
| disabled | `opacity-50`, `cursor-not-allowed`, sem hover |
| loading | `Spinner` + `aria-busy`; skeleton com `animate-pulse` suave |
| erro | `Alert tone="danger"` com mensagem objetiva do serviço (nunca genérica) |
| sucesso | `Alert tone="success"`/toast, persistente até nova ação |

## 7. Componentes (`src/components/ui`)

`Button` (variantes `primary` `secondary` `ghost` `danger` `subtle`; tamanhos `sm` `md` `lg`) ·
`IconButton` · `Badge` · `StatusPill` · `Avatar` (iniciais determinísticas) · `SearchInput` ·
`Select` · `Field` · `TextInput` · `TextArea` · `Spinner` · `Skeleton` · `EmptyState` ·
`Alert` · `Modal` · `ConfirmDialog` · `DropdownMenu` · `TooltipHint`.

Regras: todo formulário usa `Field` (label + hint + erro no campo); toda ação destrutiva usa
`ConfirmDialog`; toda ação ambígua só-ícone usa `TooltipHint` + `aria-label`; menus usam
`DropdownMenu` (teclado e `role="menu"`).

## 8. Ícones

- Biblioteca única: **lucide-react** 0.545.0, encapsulada em `src/components/ui/icons.tsx`.
- Traço `1.75`, tamanhos 16/18/20px (`sm`/`md`/`lg`), `aria-hidden` por padrão.
- Nenhum emoji é usado como ícone funcional.

## 9. Padrões de produto

- **Quadro (Kanban)**: quatro faixas derivadas do modelo real — `unread`, `open`, `pending`,
  `resolved` (inclui `closed`). Sem arrastar-e-soltar e sem etapas inventadas; a ordenação é por
  `last_message_at` e cada faixa tem scroll próprio e contador.
- **Cartão de conversa**: nome + horário, prévia em uma linha, etiquetas, chip do número WhatsApp
  quando há conexão, contador de não lidas. Estado selecionado é sutil (`accent-soft` + borda).
- **Conversa**: cabeçalho fixo com avatar, nome, telefone, conexão e ações diretas (minimizar e
  painel de informações — ações secundárias, como copiar telefone, vivem no painel do cliente),
  separadores de data em hairline, bolhas recebidas em `surface` e enviadas em `accent`,
  horários em `text-2xs`.
- **Compositor**: campo com auto-crescimento, atalho `/` abre respostas rápidas (somente insere
  texto; nunca envia), anexos existentes e indicador de envio.
- **Painel do cliente**: seções separadas por hairline (identidade, dados, etiquetas, vínculos),
  sem um card por informação.
- **Conexões**: página própria com a ação **Nova conexão** no cabeçalho (nenhuma entrada
  duplicada no topo da aplicação), status explícito (conectado/desconectado/erro), código de
  pareamento em destaque e confirmação separada para desconectar (não destrutivo) e excluir
  (destrutivo — tarefa futura).

## 10. Responsividade

| Faixa | Layout |
| --- | --- |
| ≥1280px | sidebar + quadro + conversa lado a lado; painel do cliente como gaveta |
| 1024–1279px | sidebar + (quadro **ou** conversa em tela cheia) |
| 768–1023px | sem sidebar fixa (drawer), lista **ou** conversa |
| <768px | uma coluna, seletor de faixa, navegação lista ↔ conversa com voltar |

Sem rolagem horizontal na página; quando as 4 colunas + painéis laterais não cabem no viewport,
o quadro rola horizontalmente dentro da própria faixa (com espaço reservado para a scrollbar —
nunca sobre o conteúdo).

## 11. Acessibilidade e movimento

- Navegação completa por teclado; foco sempre visível.
- **Dock flutuante de navegação (rail)**: itens só-ícone **sem contêiner** — o aside é
  transparente sobre o canvas, sem painel, cartão, vidro ou borda vertical; espaçamento generoso.
  `aria-label` e tooltip no hover/foco; magnificação progressiva por distância (gaussiana, teto
  ~1.32×) apenas com ponteiro fino e fora de `prefers-reduced-motion: reduce`; hover em forma
  circular e sutil (`ink/4`); item ativo apenas pela cor do glifo (`accent` + brilho suave) e
  `aria-current` — sem indicador circular ou caixa preenchida. A gaveta
  mobile mantém rótulos visíveis e o painel escuro — é um overlay de diálogo, não o rail; toque
  não tem hover, então esconder o texto ali degradaria acessibilidade.
- Landmarks (`nav`, `main`, `aside`), `aria-current` na navegação, `aria-pressed` no seletor de
  faixas, `aria-live` em feedbacks, `aria-busy` em carregamentos.
- Contraste mínimo AA para texto informativo (metadados em `ink-subtle`, não em `ink-faint`).
- Animações entre 0.18s e 0.26s e `prefers-reduced-motion: reduce` desativa todas as transições.
