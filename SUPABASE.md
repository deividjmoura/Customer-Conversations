# Configuração do Supabase

Guia passo a passo para criar o projeto Supabase, aplicar os
migrations, configurar autenticação, verificar a proteção dos dados
(RLS) e testar a conexão com o Next.js. Você consegue realizar tudo
aqui **sem depender de ajuda**.

---

## 1. Criar o projeto

1. Faça login em [supabase.com](https://supabase.com).
2. Clique em **New project**.
3. Preencha:
   - **Name:** um nome para o projeto.
   - **Organization:** sua organização.
   - **Database Password:** uma senha forte. **Guarde-a** (usada pelo
     CLI /migrações locais; não é a `service_role_key`).
   - **Region:** a mais próxima de você.
4. Aguarde o provisionamento (leva alguns minutos).

Após a criação, anote as informações em **Project Settings → API**:

- **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
- **anon public key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- **service_role key** (clique em **Show**) → `SUPABASE_SERVICE_ROLE_KEY`

---

## 2. Conectar o Next.js ao Supabase

1. Na raiz do projeto, copie o exemplo de variáveis:

   ```bash
   cp .env.example .env.local
   ```

2. Preencha o `.env.local` com os três valores acima. Veja a
   [ENVIRONMENT.md](./ENVIRONMENT.md) para o significado de cada um.

3. Reinicie o servidor de dev:

   ```bash
   npm run dev
   ```

---

## 3. Executar os migrations

O projeto usa SQL **básico e compatível**: você pode aplicar os
migrations diretamente no **SQL Editor** do Supabase, sem CLI.

### Opção A — SQL Editor do Supabase (mais simples)

1. No projeto Supabase, abra **SQL Editor**.
2. Abra cada arquivo de `supabase/migrations/` **um por um**, do
   mais antigo ao mais novo:

   | Ordem | Arquivo | Conteúdo |
   | --- | --- | --- |
   | 1 | `0001_init_schema.sql` | Tabelas, enums, índices e a view `conversation_summaries`. |
   | 2 | `0002_rls_policies.sql` | RLS, funções de sessão, trigger de novo usuário. |
   | 3 | `0003_seed_demo.sql` | Dados fictícios de demonstração. |
   | 4 | `0004_audit_log.sql` | Função de auditoria `record_admin_access`. |
   | 5 | `0005_realtime.sql` | Publicação Realtime + índice. |

3. Cole o conteúdo de cada arquivo e clique em **Run**.
4. Repita para os 5 arquivos, sempre na ordem numérica.

> Cada migration é **idempotente** (usa `if not exists`, `create or
> replace` e `drop ... if exists`), então é seguro reexecutar.

### Opção B — CLI do Supabase (opcional)

Se você preferir o CLI:

```bash
# Autentique no CLI (uma vez)
supabase login

# Link do projeto (pega o "db-password" do dashboard / config)
supabase link --project-ref <SEUS_IDs>

# Aplique as migrations locais
supabase db push
```

> Não há arquivo `supabase/config.toml` no repositório. Se usar o
> CLI, crie-o com os dados do seu projeto ou use `supabase link`.

---

## 4. Configurar a Autenticação (Supabase Auth)

A autenticação já está integrada. Para criar o **primeiro
administrador**:

### Criar um usuário

1. No Supabase, vá a **Authentication → Users → Add user**.
2. Cadastre um e-mail e senha.
3. Alternativamente, use a autenticação por e-mail a partir da API:

   ```sql
   -- Exemplo: criar um usuário com senha (via SQL, só para testes)
   insert into auth.users (email, password, raw_user_meta_data)
   values ('admin@empresa.com', crypt('sua-senha', gen_random_uuid()),
           jsonb_build_object('full_name', 'Administrador'));
   ```

   Em produção, prefera o painel ou a API de Auth.

### Configurações de redirect (importante)

Para que o fluxo de login funcione, adicione a URL do site nas
**redirect URLs**:

1. Vá a **Authentication → URL Configuration**.
2. Em **Site URL**, coloque sua URL de produção (ou
   `http://localhost:3000` para dev).
3. Em **Redirect URLs**, adicione:
   - `http://localhost:3000/**` (dev)
   - `https://sua-aplicacao.vercel.app/**` (produção)

O fluxo de callback já está implementado em
`src/app/auth/callback/route.ts`.

### Auto-criação do perfil

A migration `0002` cria uma trigger (`on_auth_user_created`) que
cria automaticamente um **perfil de administrador** para cada novo
usuário, associando-o à primeira organização existente. Assim, o
primeiro usuário que se cadastrar já tem acesso ao dashboard.

> Em um cenário multi-empresa real, substitua essa lógica por
> **convites por organização** (a trigger já está documentada para
> isso).

---

## 5. Verificar a proteção do banco (RLS)

A segurança está garantida pelo **Row Level Security**. O que foi
feito:

- RLS **habilitado** em todas as tabelas.
- Todas as políticas filtram por **`organization_id = current_org_id()`**
  (organização do usuário autenticado).
- Escrita (INSERT/UPDATE/DELETE) é restrita a **administradores** da
  organização (`is_org_admin`).
- A view `conversation_summaries` usa `security_invoker = true`,
  aplicando as políticas das tabelas base.

### Teste de RLS (opcional, mas recomendado)

1. Crie **duas organizações** distintas (para simular multi-tenant).
2. Crie dois usuários, cada um em uma organização.
3. Com o usuário A logado, confirme que **não** aparecem as
   conversas da organização B.

Você também pode testar direto no SQL Editor com o token do usuário:

```sql
-- Simula o uid do usuário autenticado (teste local)
set request.jwt.claims to '{"sub":"<uid-do-usuario>"}';
select * from public.conversation_summaries limit 5;
```

O resultado deve conter apenas as conversas da organização do usuário.

---

## 6. Importar / remover os dados de demonstração

A migration `0003_seed_demo.sql` cria dados **fictícios** claramente
rotulados. Eles servem para validar a interface.

### Se quiser os dados de demonstração

A migration `0003` já os insere. Basta rodar as migrations na ordem.

### Se quiser remover os dados de demonstração (produção)

```sql
delete from public.organizations where slug = 'organizacao-demonstracao';
```

O `delete` em cascata remove vendedores, conexões, clientes,
conversas e mensagens de demonstração. **Faça isso antes de importar
dados reais** para não misturar fictício com real.

> **Regra de ouro:** dados de demonstração são fictícios e jamais
> devem ser misturados com mensagens reais. A interface rotulada
> "Demonstração" fica claramente visível.

---

## 7. Testar a conexão

1. Inicie a aplicação localmente (com as variáveis definidas):

   ```bash
   npm run dev
   ```

2. Acesse `http://localhost:3000`. Você será redirecionado para
   `/login`.
3. Faça login com o usuário administrador criado no passo 4.
4. No dashboard:
   - A **lista de conversas** deve carregar.
   - **Pesquisa** e **filtros** (vendedor, data) devem funcionar.
   - Abrindo uma conversa, o **historico de mensagens** deve aparecer.
   - O **painel de informações do cliente** deve exibir os dados.

5. Verifique no Supabase que o registro de acesso foi criado:

   ```sql
   select * from public.admin_conversation_access
   order by accessed_at desc limit 10;
   ```

   Cada vez que um administrador abre uma conversa, um registro de
   auditoria é gravado (via `record_admin_access`).

---

## 8. Realtime (opcional)

A migration `0005` já adicionou as tabelas `messages` e
`conversations` à publicação `supabase_realtime`. A interface já tem
um helper preparado (`src/lib/whatsapp/realtime.ts`) para assinar
novos mensajes. A entrega em tempo real será ativada quando o
conector WhatsApp externo começar a gravar mensagens.

---

## 9. Lista de verificação de segurança

- [ ] `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`
      definidas (sem `NEXT_PUBLIC_` na service role).
- [ ] RLS habilitado e políticas testadas.
- [ ] O administrador vê **apenas** as conversas de sua organização.
- [ ] Não há `service_role_key` no client bundle.
- [ ] Dados de demonstração removidos antes da produção (ou mantidos
      apenas para ambiente de testes).
- [ ] Redirect URLs configurados no Auth.
