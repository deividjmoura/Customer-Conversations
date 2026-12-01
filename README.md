# Customer-Conversations

Módulo de **visualização de conversas de clientes** (WhatsApp) integrado
ao **Supabase**, com arquitetura preparada para uma futura conexão
real com o WhatsApp.

> **Escopo:** apenas **visualização**. Não é um CRM, não é um Kanban e
> não há funcionalidades comerciais adicionais. Também **não** há
> conexão real com o WhatsApp nesta etapa — apenas a arquitetura e
> os contratos estão prontos.

## Stack

- **Frontend:** Next.js 15, TypeScript, Tailwind CSS, componentes
  reutilizáveis — hospedagem na Vercel.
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
  documento). **Somente leitura** — não há envio de mensagens.
- **C. Informações do cliente** (lateral direita): nome, telefone,
  vendedor, última interação, quantidade de mensagens e status,
  preparada para dados futuros de CRM.

## Dois modos de funcionamento

| Modo | Onde | Descrição |
| --- | --- | --- |
| **Demo** | variáveis Supabase ausentes | Dados **fictícios** locais, rotulados como "Demonstração". |
| **Supabase** | variáveis presentes | Autenticação e dados reais, protegidos por RLS e grants mínimos. |

## Documentação

- **[SETUP.md](./SETUP.md)** — guia passo a passo.
- **[ENVIRONMENT.md](./ENVIRONMENT.md)** — variáveis de ambiente.
- **[SUPABASE.md](./SUPABASE.md)** — configuração do Supabase, migrations, auth e RLS.
- **[SECURITY.md](./SECURITY.md)** — modelo de acesso, controles e validações.
- **[DEPLOY.md](./DEPLOY.md)** — publicação na Vercel.

## Começando

### Demonstração local (sem Supabase)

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

Aplique as migrations obrigatórias conforme o [SUPABASE.md](./SUPABASE.md).
A seed fictícia `0003_seed_demo.sql` é opcional e não deve ser aplicada
em ambientes que receberão conversas reais.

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
| `0001_init_schema.sql` | Tabelas, enums, índices e a view `conversation_summaries`. |
| `0002_rls_policies.sql` | Row Level Security, funções de sessão e trigger de novo usuário. |
| `0003_seed_demo.sql` | Dados **fictícios**, opcionais e exclusivos para demonstração isolada. |
| `0004_audit_log.sql` | Função de auditoria `record_admin_access`. |
| `0005_realtime.sql` | Publicação Realtime e índice. |
| `0006_security_hardening_readonly.sql` | Isolamento por tenant, mensagens somente leitura e auditoria com escopo de organização. |
| `0007_profile_least_privilege.sql` | Permite atualizar somente o nome de exibição do próprio perfil. |
| `0008_readonly_client_privileges.sql` | Remove privilégios de cliente anônimo e bloqueia mutações diretas por clientes autenticados. |
| `0009_private_rls_helpers_readonly.sql` | Move o helper de tenant para schema interno e remove políticas de escrita obsoletas. |
| `0010_index_remaining_foreign_keys.sql` | Adiciona índices às chaves estrangeiras restantes. |\n| `0011_baileys_ingestion.sql` | RPCs privadas de ingestão Baileys, idempotência e isolamento por organização. |

Detalhes em **[SUPABASE.md](./SUPABASE.md)** e **[SECURITY.md](./SECURITY.md)**.

## Preparação para o WhatsApp

A integração é **desacoplada** do provedor. A camada de contratos está
em `src/lib/whatsapp/` (`types.ts`, `connector.ts`, `realtime.ts`).
Nenhum conector (Baileys, WPPConnect, Cloud API) é implementado nem
simulado nesta etapa. Veja as pendências no final do
**[SETUP.md](./SETUP.md)**.

## Segurança

- Supabase Auth + controle administrativo.
- RLS habilitado em todas as tabelas e view com `security_invoker = true`.
- Clientes anônimos sem privilégios nas tabelas do schema `public`.
- Clientes autenticados com leitura apenas; exceções pontuais são descritas em [SECURITY.md](./SECURITY.md).
- Helper de tenant isolado no schema `private`; auditoria exposta somente pela RPC validada.
- Nenhuma chave secreta no frontend (`service_role` nunca é exposta).

## Escopo da etapa

Nesta etapa **não** foram implementados: CRM completo, Kanban,
funcionalidades comerciais, envio de mensagens e conexão real com o
WhatsApp.
