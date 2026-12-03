# Contrato de escopo por conexão: eventos, inbox e notificações

## Auditoria e problema corrigido

- `src/components/dashboard/dashboard-shell.tsx` tem dois caminhos de INSERT: canal global de `messages` e `subscribeConversationRealtime` dos chats abertos (`src/lib/whatsapp/realtime.ts`). Ambos chamam o mesmo mecanismo de notificação. A assinatura global recebe apenas o que o Supabase/RLS permite; não foi substituída por um filtro global no servidor.
- Antes desta revisão, `notifyInboundMessage` consultava a conversa local ou `/api/conversations/:id/scope` para obter a origem, mas **não exigia que essa origem estivesse no escopo selecionado**. Portanto, a lista estava filtrada, mas som/desktop não estavam isolados.
- `src/lib/notifications.ts` continua responsável por preferências de som/desktop, visibilidade/foco, supressão de mensagens outbound/history, áudio Web Audio e Notification API. Essa política é aplicada **depois** da barreira por conexão, nunca no lugar dela. O botão existente de teste de som é uma ação explícita do usuário, não um evento de mensagem.
- A atualização automática usa `router.refresh()` com debounce, realtime de conversas/mensagens e polling de 20 segundos. Existia também um alerta por delta de não lidas: ele inventava ID `poll-...` e `source: live`, com apenas quatro segundos de supressão em relação ao realtime. Esse alerta sintético foi removido: não havia ID/origem de mensagem suficientemente confiável para deduplicar/reconhecer history. **Polling e atualização dos contadores continuam**, sem produzir som/desktop por delta.
- `messages.origin_connection_id` (quando presente) e `conversation_summaries.whatsapp_connection_id` são os identificadores persistidos. A consulta `/scope` existente autentica o usuário e usa RLS. Nome do grupo, conteúdo, telefone do cliente, sufixo e socket atual **não** determinam a conexão.

## Contrato exato da interface

Tipo exportado por `src/lib/phone-scope.ts`:

```ts
interface PhoneScope {
  mode: "all" | "single" | "multiple";
  connectionIds: string[];
}
```

Exemplos (usar UUIDs reais de `data.connections`, não números de telefone):

```ts
const onlyA: PhoneScope = { mode: "single", connectionIds: [connectionAId] };
const aAndB: PhoneScope = { mode: "multiple", connectionIds: [connectionAId, connectionBId] };
const everyone: PhoneScope = { mode: "all", connectionIds: [] };
```

- `single`: exatamente um ID único. Zero ou mais de um ID único resulta em **nenhuma conexão**, nunca `all`.
- `multiple`: união dos IDs selecionados. Lista vazia significa **nenhuma conexão**.
- `all`: todas as conexões autorizadas presentes em `data.connections`, inclusive as desconectadas; a lista `connectionIds` é ignorada. Não significa todos os tenants nem permite IDs fora da lista autorizada.
- IDs duplicados são removidos e a ordem é normalizada. Entradas inválidas não ampliam o escopo.

### Integração controlada no cliente

`DashboardShell` aceita a prop opcional `phoneScope`. A interface responsável pelo seletor mantém esse estado **na sua própria instância/sessão de usuário** e passa a seleção completa:

```tsx
const [phoneScope, setPhoneScope] = useState<PhoneScope>(initialScope);
// Ao selecionar: setPhoneScope({ mode: "multiple", connectionIds: nextIds });
<DashboardShell data={data} initialConversationId={null} phoneScope={phoneScope} />
```

A prop tem precedência sobre `data.phoneScope`; sem ambas, mantém-se a seleção única existente em `data.selectedConnectionId`. Alterar a prop invalida imediatamente as tentativas/callbacks anteriores. Atualize-a **antes de iniciar a navegação/carregamento assíncrono** da nova seleção; não aguarde a resposta HTTP para refletir a seleção no consumidor de eventos. Não usar singleton, variável de módulo nem preferência global compartilhada entre usuários.

A prop filtra os dados **já carregados**, não busca retroativamente outras caixas por conta própria. Para a lista completa de A+B/all, o carregamento de dados também deve usar o mesmo escopo, por um dos contratos abaixo. Enquanto os dados novos não chegam, eventos comprovadamente selecionados podem notificar; linhas fora do escopo não aparecem nem recebem ações de chat. Não implementar seletores nesta camada.

### Carregamento server-side e URLs

```ts
await getDashboardData({ phoneScope, archived: false });
```

`getDashboardData` aceita `phoneScope`, devolve `DashboardData.phoneScope` e aplica `.eq`/`.in` em `whatsapp_connection_id`, intersectando os IDs com `getConnectionOverview()` da sessão autenticada. Mantém o predicado de arquivamento e toda a RLS existente. Escopo vazio/inválido não carrega a conexão primária por fallback.

A rota existente `/dashboard` já aceita:

- `/dashboard?mode=single&connectionIds=<UUID-A>`
- `/dashboard?mode=multiple&connectionIds=<UUID-A>,<UUID-B>`
- `/dashboard?mode=all`
- Acrescentar `&archived=1` para arquivadas e/ou `&conversation=<UUID>` para abrir conversa **já pertencente ao escopo carregado**.

`phoneScopeFromParams` centraliza a interpretação. Parâmetros malformados não viram `all`. Sem esses parâmetros, `/dashboard?connection=<UUID>` e o cookie legado por usuário continuam funcionando. Escopo explícito `single` também alinha o contexto de conexão do servidor. O seletor visual legado continua sendo de uma conexão; **nenhum botão, seletor novo, layout ou CSS foi implementado**. A interface paralela decide os controles/persistência de multi/all e atualiza a prop ao mesmo tempo que a URL. SSR/refresh obtém o escopo da URL; uma prop controlada não é persistida automaticamente.

## Barreira de eventos e efeitos colaterais

`isEventInPhoneScope(scope, event, origin, authorizedIds)` é a regra pura e reutilizável. Exige:

1. Metadados confiáveis da conversa com `origin.id === event.conversation_id`.
2. `origin.whatsapp_connection_id` presente na lista autorizada e selecionado no escopo (ou `all`).
3. Se o evento inclui `origin_connection_id`, ele deve concordar com a conexão da conversa. Divergência é rejeitada, não corrigida/inferida.

Sem `origin_connection_id` explícito, é permitido usar o relacionamento persistido da conversa carregada sob RLS ou obtida por `/scope`. Sem nenhum desses vínculos confiáveis, ou com falha/404/retorno inconsistente do endpoint, **não há alerta nem refresh provocado por esse evento**. Não há fallback para o telefone selecionado. Apenas consultas de metadados em andamento são compartilhadas por conversa/geração; não há cache resolvido atravessando troca de usuário/escopo.

`createPhoneEventGate` adiciona geração, ativação e deduplicação. Cada DashboardShell tem sua instância; a identidade do dono inclui organização e a chave de usuário autenticado já fornecida pelo servidor (`preferenceKey`). Nenhuma seleção é escrita no banco, em localStorage global ou em estado do serviço WhatsApp.

- A geração muda a cada alteração efetiva de escopo/lista autorizada, inclusive A → B → A. Callbacks checam geração depois de lookup assíncrono e antes dos efeitos. Listeners aposentados também têm flag de cancelamento. Navegação/desmontagem/logout impedem efeitos antigos.
- Som, desktop e clique da notificação passam pela mesma barreira. Alertas nativos abertos são fechados ao trocar escopo/usuário/desmontar, e seu callback antigo perde validade.
- Realtime de conversas/mensagens fora do escopo não agenda refresh da inbox. Timers de refresh já agendados conferem a geração. O polling periódico continua atualizando dados do escopo, e o canal de status de conexões continua atualizando a lista administrativa sem gerar alertas de mensagem.
- Chats abertos verificam também conversa e origem antes de merge/leitura/notificação. Ações de leitura/envio/mídia/archive/status usam o ID **da própria conversa**, não um telefone primário arbitrário em uma lista multi/all. Guards server-side de envio/tenant não foram removidos; encaminhamento entre conexões continua sujeito às regras existentes do backend.
- Deduplicação por `[conversation_id, message.id]`, antes de qualquer `await`, cobre global + chat, replay de reconnect e remount da rota. Os últimos **2.000 IDs** ficam em memória e em `sessionStorage` com chave por organização/usuário; não guarda conteúdo/telefone. Eventos excluídos/desconhecidos também são consumidos: mudar a seleção não reproduz alertas antigos. Falha de storage mantém deduplicação em memória.

## Limitações deliberadas

- Notificações são best-effort, não uma fila de entrega garantida. Se o evento só for percebido por aumento de contadores/polling, a caixa será atualizada **sem som/desktop**; não se inventa uma mensagem live para alertar. Recuperar alertas perdidos com segurança exigiria buscar IDs reais e source das mensagens em um fluxo separado.
- Deduplicação é por usuário **nesta aba/sessão**, limitada aos últimos 2.000 IDs. Não promete exclusão mútua entre abas/dispositivos, retenção ilimitada ou sobrevivência a limpeza/bloqueio de sessionStorage. Sem storage, remount pode perder a memória de IDs, embora canais simultâneos continuem deduplicados.
- Não é um mecanismo de autorização: RLS, autenticação e validações das APIs continuam obrigatórias. Uma alteração local no filtro não concede acesso a outra organização.
- Sem alterações SQL, migrations, serviço Baileys, dados históricos, journal, chaves, produção ou deploy. O recebimento/armazenamento no backend continua independente da seleção da interface.

## Testes

- `src/lib/phone-scope.test.ts`: matriz single/multiple/all, entradas inválidas, ausência/divergência de origem, tokens A→B→A, remoção de autorização, dedup/reconnect/remount/storage, instâncias de usuários simultâneos e adaptador de URL.
- `src/components/dashboard/inbox-isolation.test.tsx`: integra os canais reais de decisão da shell com mocks de Supabase/Web Audio/Notification API; testa som e desktop, foreground, refresh por conexão, callbacks atrasados, query falha, canal aposentado, replay entre canais/remount, history/unread sem alerta sintético, usuários distintos, origem conflitante no chat, ações com conexão própria e fechamento/clique de alertas antigos. Nenhum seletor novo é usado para os testes multi/all: a prop é o contrato.
- `src/lib/data/inbox-query.test.ts`: predicados server-side de single/multiple/all, arquivamento e interseção de IDs autorizados, sem fallback ampliado.

Validação local desta revisão: `npm test` **497 testes / 67 arquivos**; `npm test --prefix whatsapp-service` **241 testes**; `npm run lint`, `npm run typecheck`, `npm run check:changelog`, `npm run build` e `git diff --check` passaram; `npm run audit` retornou **zero vulnerabilidades** na aplicação e no serviço. São **40 testes novos** de unidade/integração nesta revisão. Não foi exercitado Supabase/WhatsApp real nem entrega nativa de som/desktop em navegador/OS real; esses efeitos são mocks nas verificações automatizadas.
