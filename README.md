# Customer-Conversations

Painel de atendimento WhatsApp integrado ao **Supabase**, com múltiplas
conexões Baileys isoladas por telefone, histórico centralizado e envio de
mensagens de texto pelo painel.

O Supabase continua sendo a fonte de verdade para usuários, organizações,
conexões, conversas e mensagens. O serviço Baileys mantém uma sessão e um
diretório de credenciais independentes para cada telefone.

## Stack

- **Frontend:** Next.js 15, TypeScript, Tailwind CSS, componentes
  reutilizáveis — hospedada no **Railway** (produção).
- **Backend:** Supabase, PostgreSQL, Supabase Auth, Realtime,
  Row Level Security (RLS).

## O que o projeto entrega

Uma interface **SaaS profissional** com três áreas:

- **A. Lista de conversas** (lateral esquerda): nome do cliente,
  telefone, avatar, última mensagem, horário, indicador de não
  lidas, pesquisa e filtros (vendedor, data), ordenada por
  recência.
- **B. Visualizador de mensagens** (centro): histórico completo,
  mensagens recebidas/enviadas, horários, separação por dia,
  indicadores de lida/enviada e arquivos (imagem, áudio, vídeo,
  documento). O painel permite enviar mensagens de texto pela conta WhatsApp associada à conversa.
- **C. Informações do cliente** (lateral direita): nome, telefone,
  vendedor, última interação, quantidade de mensagens, status e
  **etiquetas** da conversa.
- **Conexões**: cada número WhatsApp tem sessão própria; o administrador
  pode parear, desconectar (sem excluir nada) e reconectar um número sem
  afetar os outros.
- **Etiquetas** e **respostas rápidas**: CRUD por organização; `/` no campo
  de rascunho abre sugestões (inserir nunca envia).

## Dois modos de funcionamento

O projeto roda automaticamente em um dos dois modos:

| Modo | Onde | Descrição |
| --- | --- | --- |
| **Demo** | variáveis Supabase ausentes | Dados **fictícios** rotulados como "Demonstração". Ideal para conhecer a interface. |
| **Supabase** | variáveis presentes | Autenticação e dados **reais**, protegidos por RLS. |

## Documentação

- **[SETUP.md](./SETUP.md)** — guia completo passo a passo (do início
  ao fim).
- **[ENVIRONMENT.md](./ENVIRONMENT.md)** — variáveis de ambiente.
- **[SUPABASE.md](./SUPABASE.md)** — configuração do Supabase,
  migrations, auth, RLS.
- **[docs/railway-operations.md](./docs/railway-operations.md)** — inventário da
  produção no Railway, checklist de verificação e recomendação sobre o serviço
  de referência `conversations`.
- **[whatsapp-service/docs/multi-session-rollout.md](./whatsapp-service/docs/multi-session-rollout.md)**
  — ordem de aplicação das migrações, deploy, verificação e rollback do
  pareamento por número.
- **[DEPLOY.md](./DEPLOY.md)** — fluxo de deploy no Railway (migrations →
  Baileys → web) e checklist.
- **[docs/legal/](./docs/legal/README.md)** — documentos legais e de
  privacidade (rascunhos operacionais pendentes de revisão profissional).

## Começando

### Demonstração (sem configurar nada)

```bash
npm install
npm run dev
```

Abra `http://localhost:3000`. Entrará no modo de demonstração com
dados fictícios.

### Modo real (com Supabase)

Siga o **[SETUP.md](./SETUP.md)**. Em resumo:

```bash
cp .env.example .env.local   # preencha com os dados do Supabase
npm run dev
```

E aplique as migrations no SQL Editor do Supabase (ordem numérica).

## Comandos

```bash
npm run dev        # ambiente de desenvolvimento
npm run build      # build de produção
npm start          # roda o build de produção
npm run typecheck  # checagem de tipos
npm test           # testes (Vitest)
```

## Testes

O projeto tem testes automatizados (Vitest) cobrindo o contrato da
integração WhatsApp, os formatters, utilitários, a detecção de modo
e os dados de demonstração.

```bash
npm test
```

## Banco de dados

Estrutura em `supabase/migrations/`:

| Migration | Descrição |
| --- | --- |
| `0001_init_schema.sql` | Tabelas (organizations, profiles, sellers, whatsapp_connections, customers, conversations, messages, audit), enums, índices e a view `conversation_summaries`. |
| `0002_rls_policies.sql` | Row Level Security, funções de sessão e trigger de novo usuário. |
| `0004_audit_log.sql` | Função de auditoria `record_admin_access`. |
| `0005_realtime.sql` | Publicação Realtime e índice. |
| `0006`–`0015` | Endurecimento de RLS, privilégios mínimos, ingestão Baileys, cadastro/reutilização de conexão e mensagens enviadas. |
| `0016`–`0018` | Inventário e ciclo de vida das conexões, desconectar/reconectar, status e leitura de conversa. |
| `0019`–`0021` | Etiquetas, respostas rápidas, origem inbound/history e paginação do histórico. |
| `0022`–`0024` | Proteção contra reassociação de telefone, CRM (notas/workflow) e RPCs com RLS/grants. |
| `0025`–`0027` | Bucket privado de mídia, unicidade global de telefone e filtro de vendedores ativos no inventário. |
| `0028` | Autorização de envio de texto escopada à organização da conversa, da conexão e do cliente. |
| `0029` | Sincronização de nomes dos contatos WhatsApp. |
| `0030` | Sincronização de nomes verificados e fotos de perfil WhatsApp. |
| `0031` | Identidade de conversa independente de chats WhatsApp (grupos/transmissão sem cliente). |
| `0032` | Camada de confiabilidade: tabela `message_outbox` (padrão outbox com máquina de estados `pending → sent → persist_pending → completed`, mais `ambiguous` e `failed`) e `ingestion_queue` (staging durável idempotente por `(session_id, remote_jid, external_message_id)`), com RPCs restritas a `service_role`. |
| `0033` | Resolução unificada de identidade: JID + `@lid` + telefone E.164, proteção de nome manual (`name_source='manual'`), avatar válido nunca sobrescrito por `NULL`, precedência de nome em `conversation_summaries` (manual → contato → pushName → telefone) e `customers` na publicação Realtime. |

Dados fictícios opcionais ficam em `supabase/seed/demo.sql`, fora do conjunto de migrations e nunca devem ser executados em produção.

Detalhes em **[SUPABASE.md](./SUPABASE.md)**.

## Integração WhatsApp

O serviço Baileys independente está em `whatsapp-service/`. Ele mantém
sessões isoladas por `whatsapp_connection_id`, persiste eventos inbound e
outbound no Supabase e aceita solicitações autenticadas de envio do painel.
O navegador nunca recebe a chave `service_role` nem o token privado do serviço.

### Confiabilidade de envio: padrão outbox

O envio de texto do painel nunca mais depende de uma corrida entre "socket
enviou" e "banco gravou" (migration `0032`):

1. `sendText()` registra a intenção em `public.message_outbox` com uma chave
   de idempotência por ação do operador — antes de tocar no socket.
2. `socket.sendMessage()` é disparado; o ack do Baileys move o outbox para
   `sent` com o `external_message_id`.
3. A persistência (RPC idempotente) roda em seguida. Se o banco falhar, o
   outbox fica `persist_pending` e a API responde **202** — o cliente vê a
   mensagem como enviada, e o worker de reconciliação conclui a gravação
   quando o banco recupera (sem chamar `sendMessage` de novo).
4. Timeout/queda de rede DURANTE o disparo deixa o desfecho desconhecido:
   o outbox vai para `ambiguous` (também 202). O reconciliador consulta o
   histórico/eco outbound antes de decidir e **nunca reenvia automaticamente
   uma mensagem ambígua** — reenvio automático é impossível por construção
   da máquina de estados.

No frontend (`src/lib/whatsapp/outbound-delivery.ts` + dashboard), um 202
gera uma bolha otimista "Enviada • Sincronizando histórico…" que some quando
a linha real chega (casamento por `external_message_id`, polling curto de
2,5s + Realtime) — sem "falha no envio" e sem CTA de reenvio.

### Fila durável de ingestão

Eventos inbound/history com falha de gravação não são mais descartados:

- WAL local em `WHATSAPP_STATE_DIR` (fora do auth dir: reset de sessão nunca
  apaga pendências) + espelho em `public.ingestion_queue`, com backoff
  exponencial e jitter e deduplicação estrita por
  `(session_id, remote_jid, external_message_id)`.
- Dreno a cada 5s e após reconexões (`connection.update = open`,
  `messaging-history.set` com `isLatest`); no boot, a fila é reidratada do
  espelho do banco.
- Esgotamento das tentativas → dead letter com motivo explícito
  (`ingestion_discarded_total`), nunca perda silenciosa.
- A origem `live`/`history` é preservada em todo o caminho.

### Fila de perfis (nomes/fotos)

Sincronizações de histórico agora enfileiram **todos** os contatos
(anteriormente limitado a 50 por lote) em uma fila assíncrona com concorrência
5 e pacing de 150ms. Regras do banco (migration `0033`): nome manual nunca é
sobrescrito, avatar válido nunca é apagado por `NULL`, e a precedência de
exibição é manual → contato → pushName → telefone formatado. O dashboard
reage via Realtime quando o worker preenche avatars depois.

### Variáveis e métricas novas

`WHATSAPP_STATE_DIR`, `WHATSAPP_OUTBOX_RECONCILE_INTERVAL_MS` e
`WHATSAPP_OUTBOX_AMBIGUOUS_GRACE_MS` estão documentadas em
[whatsapp-service/ENVIRONMENT.md](./whatsapp-service/ENVIRONMENT.md). O
`/health` passou a expor contadores agregados: `received{live,history}`,
`persisted`, `ingestion{queue_pending,recovered,discarded,…}`,
`outbox{reconciled,…}` e `profileSync{…}`.

## Segurança

- Supabase Auth + controle administrativo.
- Row Level Security em todas as tabelas (separação por organização).
- Nenhuma chave secreta no frontend (`service_role` nunca é exposta).
- Acessos administrativos às conversas registrados em auditoria.

## Escopo atual

O escopo atual inclui atendimento Kanban, conexões WhatsApp multi-sessão, recebimento e histórico disponível, envio de texto solicitado por administradores, etiquetas, respostas rápidas, notas/workflow de CRM e armazenamento privado de imagens, áudios e vídeos compatíveis. Agendamentos não fazem parte do produto neste estágio.
