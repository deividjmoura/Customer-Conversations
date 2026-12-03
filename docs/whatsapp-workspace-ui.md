# WhatsApp Web — design system e migração do workspace

## Escopo e evidências

Esta entrega é uma camada React/TypeScript/Tailwind sobre os fluxos existentes. Não substitui o motor de mensagens, não altera schema/RLS, não cria uma segunda sessão Baileys e não movimenta histórico.

Antes da implementação foram inspecionados:
- `dashboard-shell.tsx`: seleção por UUID da conexão, `canAct`, realtime, leitura, envio e reconciliação.
- `conversation-panel.tsx`: paginação/âncoras de scroll, mídia privada, player e lightbox.
- `message-composer.tsx`: request IDs, retry de mídia, gravação e atalhos `/`.
- `customer-info-panel.tsx` / `customer-crm-section.tsx`: etiquetas, status e notas persistidos.
- `connections-panel.tsx` e diálogo de pareamento do shell: sessões reais e pareamento **por código**, não QR.
- `src/lib/types.ts` e APIs existentes: não há presença/digitando, atualização de perfil comercial, bloqueio ou exclusão de conversa expostos ao frontend.

## Arquivos e pontos de inserção

Todos os caminhos de componentes abaixo são relativos a `src/components/dashboard/`.

| Arquivo | Ponto de inserção e responsabilidade |
| --- | --- |
| `tailwind.config.ts` | `theme.extend.colors`: tokens `wa-*` completos; `borderRadius.bubble` usa variável com fallback para não alterar páginas fora do workspace. |
| `src/app/globals.css` | Seção “WhatsApp workspace contract”: paleta, aliases semânticos exclusivamente em `.wa-workspace`, fonte Segoe UI, caudas, wallpaper e breakpoints. Claro/escuro/sistema respeitam `cc-theme`. |
| `public/whatsapp-doodle.svg` | Desenho vetorial local original, repetido via máscara com opacidade baixa; sem download de asset externo. |
| `dashboard-shell.tsx` | Raiz recebe `.wa-workspace`/`data-wallpaper`. No ramo de atendimento de `<main>`, insere sidebar + arena + contexto. `<ConversationBoard>`, rail, dock e diálogos existentes permanecem. `SettingsPage` é montada antes de `ConnectionsPanel`. |
| `SidebarConversations.tsx` | Lista recebida do shell já filtrada pela conexão/arquivo; busca com debounce de 120 ms, tabs Tudo/Não lidas/Grupos, fixadas primeiro, ações delegadas ao shell. Sets memorizados para preferências. |
| `conversation-card.tsx` | Variante ativada por `onMarkUnread`: nome/hora 11px na mesma linha, preview truncado, não lidas, fixar/silenciar e menu; quadro mantém variante compacta. Recibos só aparecem quando direção/status reais foram fornecidos. |
| `ChatHistory.tsx` | Fronteira tipada da arena. Encaminha props ao `ConversationPanel` existente, sem duplicar hooks de stream/composer; oferece estado vazio. |
| `conversation-panel.tsx` | Header com identidade/número ou tipo de chat, busca **no histórico carregado**, mídia e menu. Mantém nós/refs de scroll. Bubbles com caudas, separadores e formatação segura. `AttachmentCard` exportado para reutilização no contexto. |
| `MessageContent.tsx` | Subconjunto sem HTML de negrito, itálico, riscado e monoespaçado. Conteúdo do usuário continua escapado pelo React; links preservam o renderer existente. |
| `DeliveryStatus.tsx` | Ícones/rótulos acessíveis para recibos e estados de envio/persistência. Apenas `read` fica azul; `completed` não significa lida. Não muda os estados do outbox. |
| `message-composer.tsx` | Toolbar +/emoji/respostas rápidas, textarea existente autoajustável, microfone quando vazio e envio com conteúdo/anexo. Preserva validação, gravação, request IDs e retry. Aviso distingue transporte WhatsApp de histórico gerenciado pela organização. |
| `QuickReplies.tsx` | Seletor pesquisável junto ao compositor. Categorias derivadas do prefixo `categoria.atalho`, ou “Atalhos”; não inventa dados/categorias persistidas. Clique insere na posição do cursor, nunca envia. CRUD organizacional continua em `quick-reply-manager.tsx`. |
| `EmojiPicker.tsx` | Seleção leve de emojis comuns, inserção no rascunho sem dependência pesada. |
| `ContactInfo.tsx` | Adaptador do CRM existente. Abas de recursos carregados, mesma resolução autenticada de mídia/lightbox, exportação JSON explicitamente parcial, bloqueio/exclusão indisponíveis com explicação. IDs únicos mesmo com contexto desktop e drawer montados. |
| `customer-info-panel.tsx` | Slots `resourcesSlot`/`actionsSlot`; identidade recolhível com `<details>`, responsável, E.164 formatado/copiar, CRM/etiquetas/notas inalterados. |
| `SettingsPage.tsx` | Abas Conta/perfil, Conexões, Respostas rápidas, Notificações/aparência, Privacidade. Delega mutações às ferramentas reais existentes, sem novas APIs de sessão. |
| `app-sidebar.tsx` | Callbacks opcionais Conversas/Quadro/Configurações. Mantém rail de 4,25rem, variante drawer e atalhos administrativos existentes. Navegação móvel fecha ao escolher as novas áreas. |
| `top-bar.tsx` | Seletor permanente da conexão, arquivo, alertas, tema e filtros em faixa compacta. Busca superior permanece no quadro; lista tem sua busca própria. |
| `conversation-dock.tsx` | Continua a gerir abas/overflow/split; seleção de Quadro explícita, split visível a partir de 1600px. |
| `src/components/ui/menu.tsx` | Adiciona `side=top` para anexos e `side=auto` opt-in para menus da lista próximos da borda; padrão dos consumidores antigos permanece. |
| Diálogos dashboard existentes | `className="wa-workspace"` explícita em conexões, pareamento, etiquetas, CRUD de atalhos, confirmações, encaminhamento e lightbox: portais em `document.body` não herdam variáveis da raiz. |
| `src/lib/inbox-presentation.ts` | Preferências locais limitadas/validadas por usuário + UUID de conexão; storage negado degrada para sessão em memória. |
| `next.config.mjs` | `unsafe-eval` só em desenvolvimento para webpack. Embedding Arena exige `ARENA_PREVIEW=1` **e** desenvolvimento; produção mantém `frame-ancestors 'none'`/`X-Frame-Options: DENY`, mesmo com flag. |

## Responsividade e comportamento preservado

- **>=1440px, sem split:** rail + lista de 320px + arena flexível + contexto opcional de 360px que empurra a arena.
- **768–1439px:** lista de 320px + arena; contexto vira drawer com overlay, não comprime o chat.
- **<768px:** lista ou conversa; contexto em folha inferior, navegação modular em drawer.
- **>=1600px:** split de até duas conversas, sem retirar a lista. Abaixo disso a secundária é escondida e **não conta como conversa visível** para leitura/notificações.
- Overflow independente para lista, mensagens e contexto; `min-w-0`/`min-h-0` preservam limites; movimento reduzido respeitado.
- Seleção, leitura, status e envio continuam guardados por `canAct` e conexão esperada. Arquivamento/restauração usam a API anterior. Marcar não lida usa a API existente e fecha o chat para não reler imediatamente.
- Silenciar suprime som/desktop neste navegador, inclusive notificações de outra conexão; não altera contador, entrega, servidor ou preferências do WhatsApp no celular.
- O demo carrega fixtures locais via import dinâmico: IDs fictícios não passam por APIs protegidas por UUID. A validação de produção não foi relaxada.
- Nenhuma alteração em `whatsapp-service/`, migrações, autenticação ou rotas de dados nesta migração visual. `pending`, `sent`, `persist_pending`, `completed`, `ambiguous` continuam no pipeline anterior.

## Limites deliberados — não tratar como recursos de backend

- **Presença/digitando:** não expostos pelo contrato atual; não aparecem como indicadores simulados.
- **Novo atendimento:** botão localiza conversas existentes e explica a limitação. Não cria contato nem envia para número novo.
- **QR:** não exposto. Gestão de conexões e pareamento por código continuam reais.
- **Perfil comercial:** leitura da conta autenticada; alterações de nome/recado no aplicativo WhatsApp.
- **Bloqueio/exclusão:** controles desabilitados com explicação; arquivar continua funcional e não exclui histórico.
- **Mídia/links/docs e exportação:** apenas mensagens carregadas/permitidas. Exportação JSON não inclui binários, não é backup completo e não consulta histórico fora do cache.
- **Áudio:** reprodução/seek/duração reais; as barras são um indicador visual ilustrativo, não análise espectral do arquivo.
- **Status da lista:** campos opcionais de direção/recibo não são inferidos de texto, usuário ou finalização de persistência. Fontes que não os fornecem não exibem check inventado.
- **Preferências:** fixar/silenciar/wallpaper locais; notificações/tema reutilizam persistência anterior. Nenhuma sincronização dessas preferências com o celular é prometida.

## Validação e reprodução

```sh
npm ci
npm ci --prefix whatsapp-service
npm run lint
npm run typecheck
npm test
npm test --prefix whatsapp-service
npm run build
npm run check:changelog
npm run audit
# Browser local/CI comum:
npx playwright install --with-deps chromium
npm run test:e2e
```

- Vitest: **457 testes / 66 arquivos**, incluindo isolamento por conexão, mídia privada, scroll, idempotência do composer, templates/emoji sem envio, preferências corrompidas/storage negado, mute entre conexões e CSP produção/desenvolvimento.
- Serviço Baileys: **205 testes**; código do serviço inalterado.
- Playwright: **7 cenários**. Viewports 375/768/1024/1280/1440px, busca/contexto/respostas rápidas, quadro/configurações persistidas e split/dock a 1600px. Browser usa exclusivamente o modo demo, sem serviços autenticados ou operações de produção.
- Neste sandbox, Chromium veio de um pacote npm instalado somente em `.cache/browser` (ignorado), pois os hosts de distribuição do Playwright não estão liberados. A suíte usa `CHROMIUM_PATH` opcional; binários, screenshots e traces não entram no Git.
- Capturas representativas inspecionadas para desktop/tablet/mobile; não é comparação visual automatizada contra um golden do WhatsApp.
- Testes PostgreSQL não precisaram de mudanças nesta camada UI; a auditoria de banco continua no CI do PR. Não houve migrations executadas nem reparo histórico em produção.

## Conventional Commits desta entrega

1. `feat(ui): migrate inbox to WhatsApp workspace` — tokens, componentes/adaptadores, integração e preferências locais; mantém motor de mensagens.
2. `test(ui): cover WhatsApp workspace interactions and responsive layouts` — regressões de isolamento/apresentação, CSP, Playwright e tooling de teste.
3. `docs(ui): document WhatsApp migration boundaries and validation` — este mapa de inserção, limites funcionais e changelog.

Entrega somente para revisão no PR existente. Sem merge, deploy, credenciais novas ou mudanças diretas em dados de produção.
