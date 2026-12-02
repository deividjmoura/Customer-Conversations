# Publicação na Vercel (histórico)

> **Produção roda no Railway**, não na Vercel. Este documento é mantido apenas
> como referência histórica do primeiro deploy. Para produção use
> [docs/railway-operations.md](./docs/railway-operations.md) e
> [whatsapp-service/docs/multi-session-rollout.md](./whatsapp-service/docs/multi-session-rollout.md).

Guia passo a passo para hospedar a aplicação no Vercel, conectar ao
Supabase e fazer o deploy de produção. Você consegue realizar tudo
aqui **sem depender de ajuda**.

---

## 1. Pré-requisitos

- Uma conta no [Vercel](https://vercel.com).
- Um projeto Supabase criado e com as migrations aplicadas
  (veja [SUPABASE.md](./SUPABASE.md)).
- O repositório do projeto publicado no GitHub
  (veja o passo 2).

---

## 2. Publicar o repositório no GitHub

1. Crie um novo repositório no GitHub (ou use um existente).
2. Inicie o Git localmente e envie o código:

   ```bash
   git add .
   git commit -m "Módulo de visualização de conversas"
   git branch -M main
   git remote add origin https://github.com/<seu-usuario>/<repositorio>.git
   git push -u origin main
   ```

   > O `.gitignore` já exclui `node_modules`, `.next`, `.env.local`
   > e `*.tsbuildinfo`. **Nunca** commite segredos.

3. Confirme que o repositório no GitHub está completo.

---

## 3. Importar o projeto no Vercel

1. Acesse o [Vercel Dashboard](https://vercel.com/dashboard) e clique
   em **Add New → Project**.
2. Selecione o repositório do GitHub.
3. O Vercel detectará automaticamente que é um **Next.js** projeto:
   - **Framework Preset:** `Next.js` (corriga se necessário).
   - **Build Command:** `npm run build` (definido automaticamente).
   - **Output Directory:** deixe no padrão (`.next`).
4. Clique em **Deploy**. O build roda e a aplicação é publicada.

> A versão do Next.js usada é fixada em `package.json` (`15.5.29`).
> O Vercel usa o `package.json` e o `engines` para escolher o Node.js.

---

## 4. Adicionar as variáveis de ambiente

O Vercel **não** lê o `.env.local` do seu computador. Você precisa
definir as variáveis no painel:

1. No projeto Vercel, vá a **Project Settings → Environment
   Variables**.
2. Selecione o ambiente **Production** (e também **Development**, se
   quiser).
3. Adicione as variáveis (veja a [ENVIRONMENT.md](./ENVIRONMENT.md)):

   | Variável | Valor |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<projeto>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | chave **anon** do Supabase |
   | `NEXT_PUBLIC_SITE_URL` | `https://<seu-dominio>.vercel.app` |

   > A **`SUPABASE_SERVICE_ROLE_KEY`** só é necessária para tarefas
   > server-side/scripts. Se o app não usa diretamente, você pode
   > omitir. **NUNCA** adicione uma variável `NEXT_PUBLIC_` com a
   > service role.

4. Clique em **Save**.

---

## 5. Redeployar

Se você definiu as variáveis **depois** do primeiro deploy, é preciso
refazer o deploy para que elas sejam compiladas:

1. No dashboard Vercel, vá à aba **Deployments**.
2. Clique em **Redeploy** (ou entre em **Project Settings → General
   → Variables → Redeploy**).

Ou, por linha de comando:

```bash
# Instale o CLI do Vercel e faça login
npx vercel --prod
```

---

## 6. Verificar o funcionamento

1. Acesse a URL de produção fornecida pelo Vercel.
2. Se o `NEXT_PUBLIC_SUPABASE_URL` estiver definido, você será
   redirecionado para `/login`. Faça login com o usuário administrador
   do Supabase.
3. Confirme:
   - A **lista de conversas** carrega (dados reais do Supabase).
   - **Pesquisa** e **filtros** funcionam.
   - O **historico de mensagens** aparece.
   - O **painel do cliente** exibe os dados.
4. Abra a URL de produção no navegador **privado/incognito** para
   simular um novo usuário e confirmar que a autenticação exige
   login.

---

## 7. Domínio personalizado (opcional)

1. Em **Project Settings → Domains**, adicione seu domínio.
2. Atualize **`NEXT_PUBLIC_SITE_URL`** para a URL do novo domínio.
3. No Supabase (**Authentication → URL Configuration**), adicione o
   novo domínio às **Redirect URLs**.
4. Redeploye.

---

## 8. Atualizações futuras

Para cada nova push no `main`, o Vercel cria um **Deployment de
Produção** automaticamente (se o repositório estiver conectado
corretamente). Você pode:

- **Promote** um Deployment de Preview para Produção.
- Configurar **Auto Deploy** (default: ativado para `main`).

> Antes de promover, certifique-se de que as migrations novas foram
> aplicadas no Supabase (veja [SUPABASE.md](./SUPABASE.md)).

---

## 9. Lista de verificação de deploy

- [ ] Repositório no GitHub atualizado (`main`).
- [ ] Projeto Vercel criado com preset **Next.js**.
- [ ] Variáveis de ambiente definidas no Vercel (Production).
- [ ] Redeploy feito após definir as variáveis.
- [ ] Login e funcionalidades testados na URL de produção.
- [ ] `NEXT_PUBLIC_SITE_URL` apontando para a URL real.
- [ ] Redirect URLs do Supabase Auth incluindo o domínio de produção.
