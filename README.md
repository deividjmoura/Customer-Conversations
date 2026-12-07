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
- **Conexões**: cada número WhatsApp tem sessão própria e pode receber
  um nome visual personalizado (sempre exibido junto ao telefone); o
  administrador pode parear, renomear, desconectar, reconectar e retomar
  exclusões definitivas parciais sem afetar outras conexões.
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
- **[docs/architecture/connection-management.md](./docs/architecture/connection-management.md)** — arquitetura, ownership multi-tenant, nomes e exclusão retomável de conexões.
- **[docs/navigation-and-auth.md](./docs/navigation-and-auth.md)** — histórico Voltar/Avançar, diálogos e encerramento de sessão.
- **[docs/testing.md](./docs/testing.md)** — comandos de CI, cobertura de regressão e integração local/descartável sem staging hospedado.
- **[whatsapp-service/docs/multi-session-rollout.md](./whatsapp-service/docs/multi-session-rollout.md)**
  — ordem de aplicação das migrações, deploy, verificação e rollback do
  pareamento por número.
- **[DEPLOY.md](./DEPLOY.md)** — fluxo de deploy no Railway (migrations →
  Baileys → web) e checklist.
- **[docs/auth-email-and-smtp.md](./docs/auth-email-and-smtp.md)** — templates de
  e-mail transacional de acesso (`supabase/templates/`) e status/checklist do SMTP.
- **[CONTRIBUTING.md](./CONTRIBUTING.md)** — padrão de changelog, versionamento
  semântico e preparação de releases.
- **[docs/legal/](./docs/legal/README.md)** — documentos jurídicos e institucionais
  (minutas alinhadas ao código e servidas nas rotas públicas `/privacidade`, `/termos`,
  `/uso-aceitavel`, `/seguranca`, `/dpa`, `/retencao-e-exclusao`,
  `/consentimento-whatsapp`, `/resposta-a-incidentes` e `/contato`, sujeitas a revisão jurídica).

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
| `0031`–`0034`, `0037`–`0038`, `0048`–`0049` | Chats em grupo/transmissão, documentos e mídia outbound idempotente, encaminhamento escopado por tenant, diagnóstico de ingestão e caixa de entrada/arquivamento por conexão. |
| `0038_connection_scoped_inbox.sql` | Escopo explícito por conexão WhatsApp, imutabilidade de `origin_connection_id` e arquivamento persistente. |
| `0039_whatsapp_connection_purge.sql` | Exclusão definitiva e segura de conexão WhatsApp por `connection_id`, proteção da conexão principal e trilha `whatsapp_connection_purges`. |
| `0040_email_auth_provisioning_and_consents.sql` | Provisionamento pós-confirmação de e-mail, convites, aceites legais e rate limit atômico em PostgreSQL. |
| `0040_backfill_legacy_message_origin.sql` | Backfill conservador da origem de mensagens históricas; registros sem origem comprovável permanecem sem atribuição. |
| `0041_organization_account_deletion.sql` | Exclusão integral, retomável e multi-tenant da organização e contas associadas. |
| `0042_organization_deletion_legal_acceptance_fk.sql` | Ajusta a FK de aceites legais para a exclusão integral da organização. |
| `0043_whatsapp_connection_display_name.sql` | Adiciona nome visual opcional por conexão e RPC de renomeação restrita ao admin da mesma organização (validada em PostgreSQL 17 descartável no CI e aplicada em produção em 2026-12-04). |

**Histórico de migrations:** os dois arquivos locais com prefixo `0040` são migrations distintas, já registradas no Supabase em versões timestampadas diferentes. O histórico remoto registra primeiro `0040_email_auth_provisioning_and_consents` e depois `0040_backfill_legacy_message_origin`. Não renumerar, sobrescrever ou reordenar silenciosamente esses arquivos.

Dados fictícios opcionais ficam em `supabase/seed/demo.sql`, fora do conjunto de migrations e nunca devem ser executados em produção.

Detalhes em **[SUPABASE.md](./SUPABASE.md)**.

## Integração WhatsApp

O serviço Baileys independente está em `whatsapp-service/`. Ele mantém
sessões isoladas por `whatsapp_connection_id`, persiste eventos inbound e
outbound no Supabase e aceita solicitações autenticadas de envio do painel.
O navegador nunca recebe a chave `service_role` nem o token privado do serviço.

## Segurança

- Autenticação exclusivamente por e-mail via link mágico (Supabase Auth + PKCE), sem senhas e com criação de organização somente após confirmação do e-mail.
- Row Level Security em todas as tabelas operacionais (isolamento estrito por organização).
- Nenhuma chave secreta no frontend (`service_role` nunca é exposta).
- Acessos administrativos e aceites legais (`Termos`, `Privacidade` e `Conexão WhatsApp`) registrados em auditoria.

## Identificação institucional do fornecedor

- **Produto:** Customer Conversations
- **Nome empresarial:** 69.987.201 DEIVID DE JESUS DE MOURA
- **Titular:** Deivid de Jesus de Moura
- **CNPJ:** 69.987.201/0001-20 (Empresário individual — MEI · Situação: ATIVA)
- **Contato e privacidade (LGPD):** `servicosdegestaoqradmin@gmail.com`

## Escopo atual

O escopo atual inclui cadastro e login exclusivamente por e-mail, atendimento em caixa de entrada e quadro Kanban, conexões WhatsApp multi-sessão via Baileys (integração não oficial, mediante declaração expressa do administrador), recebimento e histórico disponível, envio de texto/mídia, encaminhar, responder (com citação visual) e excluir mensagens do painel (exclusão local) autorizados por administradores, etiquetas, respostas rápidas, notas/workflow de CRM e armazenamento privado de imagens, áudios, vídeos e documentos compatíveis. Agendamentos não fazem parte do produto neste estágio.
