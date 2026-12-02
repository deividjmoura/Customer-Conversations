# Configuração — Guia Passo a Passo

Este guia cobre instalação, configuração do Supabase, autenticação,
validação de segurança e publicação no Railway.

Documentação relacionada:
- [ENVIRONMENT.md](./ENVIRONMENT.md) — variáveis de ambiente
- [SUPABASE.md](./SUPABASE.md) — migrations, Auth e RLS
- [SECURITY.md](./SECURITY.md) — controles e matriz de permissões
- [DEPLOY.md](./DEPLOY.md) — deploy no Railway

## 0. Requisitos

- Node.js `>= 18.18.0`
- npm
- Contas no GitHub, Supabase e Railway

## 1. Obter o código

```bash
git clone https://github.com/deividjmoura/Customer-Conversations.git
cd Customer-Conversations
npm install
```

## 2. Demonstração local

Sem variáveis Supabase, o projeto usa dados fictícios locais,
identificados como demonstração:

```bash
npm run dev
```

Abra `http://localhost:3000`.

## 3. Configurar o Supabase

Crie um projeto dedicado no Supabase e copie:
- Project URL
- anon public key

Não configure a service role no frontend. A aplicação atual não
precisa dela para leitura.

## 4. Variáveis de ambiente

Crie `.env.local`:

```bash
cp .env.example .env.local
```

Preencha:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://<projeto>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<chave-anon>
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

Não coloque segredos em variáveis `NEXT_PUBLIC_*`.

## 5. Aplicar migrations

No SQL Editor do Supabase, aplique, um por vez e na ordem:
1. `0001_init_schema.sql`
2. `0002_rls_policies.sql`
3. `0004_audit_log.sql`
4. `0005_realtime.sql`
5. `0006_security_hardening_readonly.sql`
6. `0007_profile_least_privilege.sql`
7. `0008_readonly_client_privileges.sql`
8. `0009_private_rls_helpers_readonly.sql`
9. `0010_index_remaining_foreign_keys.sql`

**Não aplique `0003_seed_demo.sql` em um ambiente que receberá
conversas reais.** Ela contém dados fictícios e é destinada apenas a
uma base isolada de demonstração. O banco conectado ao projeto foi
mantido vazio intencionalmente.

Atenção: `supabase db push` executa todas as migrations pendentes,
inclusive a seed `0003`. Não use esse comando em um ambiente real
sem antes excluir a seed do conjunto de migrations.

## 6. Configurar autenticação

1. No Supabase, abra **Authentication → URL Configuration**.
2. Configure a Site URL para o domínio do ambiente.
3. Adicione `http://localhost:3000/**` às Redirect URLs locais.
4. Em **Authentication → Users → Add user**, crie o primeiro usuário.

A trigger cria um perfil de administrador e uma organização exclusiva
para cada novo cadastro. O comportamento antigo de associar usuários
à primeira organização foi substituído pela migration `0006`.

## 7. Validar segurança

Confirme que:
- RLS está habilitado em todas as tabelas públicas.
- `anon` não tem privilégios nas tabelas/views públicas.
- `authenticated` tem leitura, mas não escrita direta.
- Só `profiles.full_name` pode ser atualizado pelo próprio usuário.
- `profiles.role` e `profiles.organization_id` não podem ser alterados
  pelo cliente.
- O helper de tenant está no schema interno `private`.
- A view `conversation_summaries` usa `security_invoker = true`.

Veja os comandos e resultados esperados em [SECURITY.md](./SECURITY.md).

## 8. Testar localmente

```bash
npm run dev
npm run typecheck
npm test
npm run build
```

Acesse `http://localhost:3000/login`, autentique-se e valide a
interface. A lista de conversas permanecerá vazia até que dados
válidos sejam importados por uma integração confiável.

## 9. Publicar no Railway

1. Crie/conecte o serviço web (`customer-conversations-web`) ao repositório.
2. Configure as variáveis de ambiente no escopo correto
   (veja [ENVIRONMENT.md](./ENVIRONMENT.md)):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_SITE_URL`
3. Valide o ambiente antes de apontar o domínio de produção
   (autenticação, RLS e fluxo de dados).
4. Configure Redirect URLs correspondentes no Supabase Auth.
5. Para o serviço Baileys, siga
   [whatsapp-service/docs/multi-session-rollout.md](./whatsapp-service/docs/multi-session-rollout.md)
   preservando `WHATSAPP_CONNECTION_ID` e o volume `whatsapp-auth`.

Não publique variáveis secretas no navegador. Não exponha o domínio de
produção antes de validar autenticação, RLS e fluxo de dados.

## 10. Critérios de aceitação

- [ ] Login Supabase funcional.
- [ ] RLS e grants mínimos validados.
- [ ] Isolamento por organização validado com dois usuários.
- [ ] Visualização de conversas e mensagens após ingestão confiável.
- [ ] Auditoria de acesso funcional.
- [ ] Testes, typecheck e build aprovados.
- [ ] Ambiente validado antes de apontar produção.

## 11. Pendências

A integração WhatsApp multi-conta está implementada (serviço Baileys
isolado por número, pareamento por código, envio de texto pelo painel,
CRM com etiquetas/respostas rápidas e Kanban). Pendências atuais:

- Confirmar a aplicação das migrations `0020`–`0027` no projeto Supabase de
  produção (status em [SUPABASE.md](./SUPABASE.md)).
- Revisão jurídica profissional dos documentos de `docs/legal/` (rascunhos).
- Validação visual/E2E do painel em navegadores reais (viewports desktop e
  mobile).
