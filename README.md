# Customer-Conversations

Módulo de **visualização de conversas de clientes** integrado ao Supabase, com conexão WhatsApp por sessão vinculada via Baileys em um serviço independente.

> **Escopo:** visualização e organização de conversas para uso interno. Não usa a API oficial da Meta, não envia mensagens, não responde automaticamente e não sincroniza o histórico anterior.

## Stack

- **Frontend:** Next.js 15, TypeScript e Tailwind CSS, hospedado na Vercel.
- **Backend:** Supabase, PostgreSQL, Auth, Realtime e Row Level Security.
- **Conector WhatsApp:** Node.js e Baileys, executado como serviço independente na Railway.

## O que o projeto entrega

- Lista de conversas com cliente, telefone, última mensagem, horário e não lidas.
- Visualizador somente leitura de mensagens recebidas e enviadas.
- Informações do cliente, vendedor e conexão.
- Isolamento multi-tenant por organização.

## Documentação

- [SETUP.md](./SETUP.md): configuração da aplicação.
- [ENVIRONMENT.md](./ENVIRONMENT.md): variáveis de ambiente.
- [SUPABASE.md](./SUPABASE.md): migrations, Auth, RLS e RPCs de ingestão.
- [SECURITY.md](./SECURITY.md): modelo de acesso e controles.
- [DEPLOY.md](./DEPLOY.md): publicação do frontend.
- [whatsapp-service/README.md](./whatsapp-service/README.md): serviço Baileys e configuração Railway.

## Banco de dados

As migrations ficam em `supabase/migrations/`. A migration `0011_baileys_ingestion.sql` adiciona RPCs restritas ao papel `service_role`, idempotência e criação segura de clientes/conversas. Aplique as migrations obrigatórias em ordem, conforme [SUPABASE.md](./SUPABASE.md). A seed `0003_seed_demo.sql` é opcional e não deve ser aplicada em bancos com dados reais.

## Conector WhatsApp

O serviço em `whatsapp-service/` é inspirado na ponte Baileys do SEGA_stats_bot. Ele captura mensagens diretas recebidas e enviadas pela conta vinculada, persistindo os eventos no Supabase por RPC restrita.

Limites atuais:
- Somente chats individuais com JID de número de telefone.
- Grupos, status, broadcasts e identificadores LID são ignorados.
- Sincronização do histórico é desativada.
- Mídias não são baixadas; somente tipo, legenda e metadados básicos são armazenados.
- Nenhuma chamada de envio de mensagem existe no serviço.
- Sessão persistida em volume privado da Railway.
- A chave `service_role` fica somente nas variáveis privadas da Railway, nunca na Vercel ou no navegador.

Baileys é uma biblioteca comunitária não oficial e pode sofrer instabilidade, mudanças ou restrições pelo WhatsApp. Uso interno não elimina esses riscos.

## Desenvolvimento

Na raiz do projeto:

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

No serviço Baileys:

```bash
cd whatsapp-service
npm install
npm test
```
