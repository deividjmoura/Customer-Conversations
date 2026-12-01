# Configuração — Guia Passo a Passo

Este é o guia **completo** para configurar o projeto do início ao fim,
sem depender de ajuda. Ele cobre: configuração do Supabase,
conexão com o Next.js, variáveis de ambiente, execução de
migrations, configuração de autenticação, verificação do RLS, teste
da conexão, publicação no GitHub, configuração da Vercel, deploy e
verificação.

Para detalhes específicos, consulte também:
- [ENVIRONMENT.md](./ENVIRONMENT.md) — variáveis de ambiente
- [SUPABASE.md](./SUPABASE.md) — detalhes do Supabase
- [DEPLOY.md](./DEPLOY.md) — detalhes do Vercel

---

## 0. Requisitos

- **Node.js** `>= 18.18.0` (18 ou superior). Verifique:

  ```bash
  node -v
  ```

- **npm** (incluído no Node).
- Uma conta no **[Supabase](https://supabase.com)**.
- Uma conta no **[Vercel](https://vercel.com)** (para a publicação).
- Uma conta no **[GitHub](https://github.com)** (para o repositório).

---

## 1. Obter o código

Clone o repositório:

```bash
git clone https://github.com/<seu-usuario>/<repositorio>.git
cd <repositorio>
```

Instale as dependências:

```bash
npm install
```

> O projeto funciona em **dois modos**. Sem variáveis do Supabase, ele
> roda em **demonstração** com dados fictícios rotulados — perfeito
> para conhecer a interface antes de configurar o Supabase.

---

## 2. Rodar em demonstração (sem Supabase)

Para validar a interface rapidamente:

```bash
npm run dev
```

Abra `http://localhost:3000`. Você entrará no **modo de
demonstração** com dados fictícios, claramente identificados como
"Demonstração". Nada de real é chamado.

> Quando configurar o Supabase (passo 3), o aplicativo passará a usar
> dados reais e exigirá login.

---

## 3. Criar o projeto Supabase

1. Acesse [supabase.com](https://supabase.com) → **New project**.
2. Defina nome, organização, senha do banco (**guarde-a**) e região.
3. Aguarde o provisionamento.
4. Em **Project Settings → API**, copie:
   - **Project URL**
   - **anon public key**
   - **service_role key** (clique em **Show**)

> Documentação detalhada: [SUPABASE.md](./SUPABASE.md), passo 1.

---

## 4. Conectar o Next.js ao Supabase (variáveis de ambiente)

1. Na raiz do projeto:

   ```bash
   cp .env.example .env.local
   ```

2. Edite `.env.local` e preencha:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<projeto>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<chave-anon>
   SUPABASE_SERVICE_ROLE_KEY=<chave-service-role>
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   ```

> A chave `SUPABASE_SERVICE_ROLE_KEY` **não** tem o prefixo
> `NEXT_PUBLIC_`, portanto **nunca** vai para o navegador. Se o app não
> usa diretamente, você pode removê-la.

> Detalhes das variáveis: [ENVIRONMENT.md](./ENVIRONMENT.md).

---

## 5. Executar os migrations

Abra o **SQL Editor** do Supabase e execute os arquivos de
`supabase/migrations/`, **um por um, na ordem**:

1. `0001_init_schema.sql`
2. `0002_rls_policies.sql`
3. `0003_seed_demo.sql` (dados de demonstração fictícios)
4. `0004_audit_log.sql`
5. `0005_realtime.sql`

> Cada migration é **idempotente** — segura para reexecutar.
> Detalhes e opção com o CLI: [SUPABASE.md](./SUPABASE.md), passo 3.

---

## 6. Configurar a Autenticação

1. No Supabase, vá a **Authentication → URL Configuration**.
2. Em **Site URL**, coloque `http://localhost:3000` (dev).
3. Em **Redirect URLs**, adicione `http://localhost:3000/**`.
4. Crie o **primeiro administrador**:
   - **Authentication → Users → Add user** (e-mail + senha),
     **ou** registre-se pelo próprio app em `/login`.

A trigger de `0002` cria automaticamente o perfil de administrador
quando um novo usuário se cadastra, associando-o à primeira
organização.

> Detalhes: [SUPABASE.md](./SUPABASE.md), passo 4.

---

## 7. Verificar a proteção do banco (RLS)

O banco está protegido por **Row Level Security**. Para testar:

1. Com um usuário logado, confirme que ele vê **apenas** as
   conversas de sua organização.
2. No SQL Editor, você pode simular:

   ```sql
   set request.jwt.claims to '{"sub":"<uid-do-usuario>"}';
   select * from public.conversation_summaries limit 5;
   ```

> Todas as tabelas têm RLS habilitado e filtram por
> `organization_id`. Detalhes: [SUPABASE.md](./SUPABASE.md), passo 5.

---

## 8. Testar a conexão localmente

Com as variáveis definidas (passo 4) e as migrations aplicadas
(passo 5):

```bash
npm run dev
```

1. Acesse `http://localhost:3000` → redirecionado para `/login`.
2. Faça login com o administrador criado no passo 6.
3. Teste:
   - **Lista de conversas** carrega.
   - **Pesquisa** e **filtros** (vendedor, data) funcionam.
   - **Visualização de mensagens** funciona (sem envio).
   - **Informações do cliente** são exibidas.
4. Verifique a auditoria no SQL:

   ```sql
   select * from public.admin_conversation_access
   order by accessed_at desc limit 10;
   ```

> Se as variáveis ainda não estiverem definidas, o app continua no
> **modo demonstração** — as mensagens e conversas são fictícias.

---

## 9. Publicar no GitHub

```bash
git add .
git commit -m "Módulo de visualização de conversas"
git branch -M main
git remote add origin https://github.com/<seu-usuario>/<repositorio>.git
git push -u origin main
```

> O `.gitignore` já exclui `node_modules`, `.next`, `.env.local`.
> **Nunca** commite segredos.

---

## 10. Configurar e publicar na Vercel

1. No [Vercel](https://vercel.com/dashboard), clique em
   **Add New → Project** e selecione o repositório.
2. Confirme o preset **Next.js**.
3. Em **Project Settings → Environment Variables**, adicione
   (Production):

   | Variável | Valor |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<projeto>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `<chave-anon>` |
   | `NEXT_PUBLIC_SITE_URL` | `https://<seu-dominio>.vercel.app` |

4. **Redeploy** para incorporar as variáveis.
5. Acesse a URL de produção e teste o login e as funcionalidades.

> Detalhes: [DEPLOY.md](./DEPLOY.md).

---

## 11. Validações finais (critérios de aceitação)

- [ ] A aplicação funciona **localmente**.
- [ ] A **autenticação** está integrada ao Supabase.
- [ ] A **lista de conversas** funciona.
- [ ] A **pesquisa** funciona.
- [ ] Os **filtros** (vendedor, data) funcionam.
- [ ] A **visualização das mensagens** funciona.
- [ ] As **informações do cliente** são exibidas.
- [ ] O **banco** está estruturado e protegido (RLS).
- [ ] Os **dados de demonstração** estão identificados (e removidos
      em produção, se desejado).
- [ ] O **build de produção** passa (`npm run build`).
- [ ] A aplicação está **preparada para publicação na Vercel**.

Comandos para validar:

```bash
npm run typecheck   # tipos OK
npm test            # testes passam
npm run build       # build de produção passa
```

---

## 12. Pendências

A **integração real com o WhatsApp** **não** é implementada nesta
etapa — apenas a arquitetura/contratos estão prontos. Para implementar
futuramente:

- Implementar um `WhatsAppConnector` concreto
  (ver `src/lib/whatsapp/connector.ts`).
- Enviar eventos normalizados ao webhook
  `POST /api/whatsapp/webhook` (contrato em
  `src/lib/whatsapp/types.ts`).
- Ative o subscribe Realtime em `src/lib/whatsapp/realtime.ts`.

**Nenhuma conexão real é simulada** no estado atual do projeto.
