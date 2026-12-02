# Relatório de entrega — redesign visual

Branch: `arena/5419a3a8-customer-conversations` (base `2e803ea` de `main`).
Data: 2025-12-02. **Nenhum deploy foi executado.**

---

## 1. Resumo do redesign

O produto passou de um layout de três blocos (header de 56 px + lista de 320/384 px + visualizador)
para uma **central de atendimento em quadro**, com navegação lateral permanente, cabeçalho
contextual, quadro dividido em quatro faixas derivadas dos estados reais do modelo, painel de
conversa com hierarquia de leitura e painel do cliente em gaveta.

O que mudou de verdade (não só cor):

- **Composição.** Sidebar escura e recolhível (248 px ↔ 72 px) ancora a navegação; o quadro ocupa
  a área central com faixas de scroll independente; a conversa é um painel próprio, não “resto”
  da tela. O espaço vertical é contínuo (`h-[100dvh]`), sem barras duplicadas.
- **Hierarquia.** Nome → prévia → metadados nos cartões; cabeçalho de conversa fixo; datas em
  separadores hairline; horários rebaixados a `text-2xs`; cor forte reservada a micro-indicadores
  (não lidas, status de conexão, alerta).
- **Navegação.** “Quadro”, “Atendimento”, “Etiquetas”, “Respostas rápidas” e “Conexões” passaram a
  ser itens reais com destino (link para `/dashboard`, ação para as áreas complementares). Nenhum
  item sem função.
- **Identidade.** Paleta quente-neutra (`#f6f5f2`) + verde profundo (`#125f4e`) em vez de azul
  Tailwind padrão; Inter única; raios de 10/14/18 px; sombras de 1–3 px.
- **Interação.** Modais, dropdowns, tooltips, confirmações e estados de loading/erro/vazio seguem
  um único padrão; foco visível em tudo; `prefers-reduced-motion` respeitado.

## 2. Telas alteradas

| Tela | Alteração |
| --- | --- |
| `/login` | Reescrita: painel de marca (rail escuro com textura de pontos, proposta de valor, 3 destaques) + formulário em superfície. Modo demonstração agora renderiza no servidor (CTA visível sem hidratação). |
| `/dashboard` | Reestruturada em sidebar + topbar + quadro + conversa + gaveta do cliente. |
| Áreas complementares | Etiquetas, respostas rápidas e conexões WhatsApp passaram para modais no design system. |

## 3. Componentes

**Criados:** `app-sidebar`, `top-bar`, `conversation-board`, `conversation-card`,
`conversation-panel`, `ui/menu` (DropdownMenu), `ui/overlay` (Modal/ConfirmDialog),
`ui/tooltip`, além dos módulos puros `lib/design.ts` (faixas, filtros, agrupamento),
`lib/status.ts` (status de conexão) e `lib/avatar.ts` (iniciais determinísticas).

**Reutilizados/refeitos:** `ui/button`, `ui/badge`, `ui/avatar`, `ui/inputs`, `ui/feedback`,
`ui/icons`, `dashboard-shell`, `customer-info-panel`, `tag-manager`, `tag-chips`,
`quick-reply-manager`, `connections-panel`, `message-composer`.

**Removidos:** `conversation-list.tsx` e `message-viewer.tsx` (substituídos por quadro + painel;
nada os importava mais). Nenhuma funcionalidade foi perdida: busca, filtros, seleção, marcação de
leitura, realtime, paginação de histórico e pareamento continuam no `dashboard-shell`.

## 4. Design system

Documentado em `docs/design-system.md`. Resumo:

- Tokens semânticos em `globals.css` (`canvas`, `surface`, `raised`, `ink`/`muted`/`subtle`/`faint`,
  `line`/`line-strong`, `accent`/`strong`/`soft`/`ring`, `success`, `warning`, `danger`, `info`,
  `sidebar`), expostos no Tailwind com `<alpha-value>`.
- Tipografia: Inter, pesos 400/500/600, escala `2xs…3xl`, `eyebrow` para rótulos de seção.
- Raios `control`/`card`/`panel`; sombras `card`/`raised`/`pop`/`drawer`; animações de 0,18–0,26 s
  com `prefers-reduced-motion`.
- Estados padronizados: hover, `focus-visible` (anel `accent-ring`), selecionado, ativo, disabled,
  loading (`aria-busy`), erro (mensagem real do serviço) e sucesso.

## 5. Biblioteca de ícones

**Lucide (`lucide-react` 0.545.0)**, já presente no projeto — nenhuma segunda biblioteca foi
instalada. Encapsulada em `src/components/ui/icons.tsx` com traço `1.75`, tamanhos 16/18/20 px e
`aria-hidden`. Nenhum emoji é usado como ícone funcional. Ações só-ícone têm `aria-label` e
tooltip.

## 6. Testes e verificações executados

| Verificação | Resultado |
| --- | --- |
| `npx tsc --noEmit` | **sem erros** |
| `npx vitest run` (suíte completa) | **21 arquivos, 152 testes, todos passando** |
| `npm run build` | **sucesso** — `/dashboard` 37 kB (222 kB First Load), `/login` 5,33 kB |
| `curl /login` | 200, 20 KB |
| `curl /dashboard` | 200, 57 KB |
| CSS gerado | 58 KB; tokens, `h-[100dvh]`, `min(34rem,78%)`, `.bubble`, `.field` presentes |
| Fonte Inter (woff2) | 200, 48 KB |

Novos testes: `src/lib/design.test.ts` (13), `src/lib/ui.test.ts` (6),
`src/components/dashboard/dashboard-shell.test.tsx` (5 — navegação, 4 faixas, conversa,
estado vazio, login demo e login configurado).

## 7. Problemas encontrados

1. **Screenshots não puderam ser gerados neste ambiente.** Puppeteer/chromium falha por ausência
   de `libnss3.so`; WeasyPrint é inviável (sem `libpango`/`libcairo`) e não há gerenciador de
   pacotes com repositório acessível. A revisão visual foi feita por inspeção estrutural do HTML/CSS
   servido + revisão de classes responsivas, e o app está **rodando em preview** para conferência
   humana em várias larguras. Não há artefato de imagem “antes/depois” — apenas o registro da
   baseline (abaixo).
2. **Contraste insuficiente na primeira versão** dos metadados (`ink-subtle` ~3,1:1 e horários em
   `ink-faint` ~2,2:1). Corrigido: `ink-subtle` → `#68736e` (~4,9:1) e horários/mensagens passaram
   de `ink-faint` para `ink-subtle`.
3. **CTA de demonstração dependia de hidratação** (estado `demoReady` em `useEffect`): sem JS o
   login ficava sem ação. Removido — a configuração do Supabase é conhecida no servidor.
4. **Lucide não aceita `title`**: status de mensagem movido para um `<span title>` envoltório.
5. **Sidebar recolhida perdia nome acessível**: adicionado `aria-label` além do `title`.
6. **Preview em host de proxy**: adicionado `allowedDevOrigins: ["*.e2b.app"]` em `next.config.mjs`
   (só desenvolvimento; não afeta o build de produção, que já foi validado sem ele).

Baseline visual “antes”, para comparação: paleta apenas `brand`/`slate`, header 56 px, lista
320/384 px, painel do cliente 320 px, bolhas `brand-600`, badges pastel, ícones 20 px com traço 2
desenhados à mão, animações de 0,2–0,25 s.

## 8. Funcionalidades preservadas

- Autenticação Supabase (`signInWithPassword`), middleware e callback — inalterados.
- Permissões e RLS: nenhuma consulta, policy ou migração alterada.
- Realtime, cache de mensagens, paginação (“Carregar anteriores”), marcação de leitura
  (`/api/conversations/:id/read`) e envio — mesma lógica, agora no `dashboard-shell`.
- Integração WhatsApp: webhook, listagem de conexões, `disconnect`/`reconnect`, pareamento
  (`POST /api/whatsapp/pairing`) — mesmos contratos e mensagens de erro reais do serviço.
- Etiquetas, respostas rápidas, anexos, indicadores de leitura e busca/filtros — mesmas regras;
  respostas rápidas continuam **apenas inserindo texto** (nunca enviam).
- O serviço `conversations` não foi tocado.

## 9. Deploy

**Nenhum deploy foi executado** — nem em produção, nem em Railway, nem em preview pública. O
`next dev` local serve apenas para conferência visual e será encerrado. As ações que dependem de
humano continuam pendentes: aplicar migrações, publicar serviço/web e confirmar uma mensagem real.

## 10. Screenshots

Não disponíveis (item 7.1). Em substituição, o app está disponível em preview local para inspeção
em 390 px (celular), 768 px (tablet), 1280 px (notebook) e 1600 px (desktop), com o modo
demonstração ativo.
