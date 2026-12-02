# Variáveis de Ambiente

Este documento descreve todas as variáveis de ambiente do projeto,
onde são usadas e os valores esperados. Ele existe para que você
configure o projeto **sem depender de ajuda**.

---

## 1. Resumo rápido

O projeto tem **dois modos** de funcionamento, definidos automaticamente
pelas variáveis `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`:

| Variáveis presentes? | Modo | O que acontece |
| --- | --- | --- |
| **Não** | `demo` | A aplicação roda com **dados fictícios** rotulados como "Demonstração". Não há autenticação nem chamadas ao Supabase. Ideal para validar a interface. |
| **Sim** | `supabase` | A aplicação usa o Supabase real: autenticação, lista, pesquisa, filtros e mensagens. |

Não é necessário configurar nenhuma variável para rodar em modo
demonstração. Para o modo real, veja a tabela abaixo.

---

## 2. Variáveis

### `NEXT_PUBLIC_SUPABASE_URL`

- **Onde:** frontend (navegador) **e** servidor.
- **O que é:** URL base do seu projeto Supabase, no formato
  `https://<projeto>.supabase.co`.
- **Onde obter:** no projeto Supabase, em **Project Settings → API**,
  campo **Project URL**.
- **Ex.:** `https://abcdefghijklmnop.supabase.co`

> Variável pública (`NEXT_PUBLIC_`). É seguro estar no navegador:
> a segurança real é garantida pelo **Row Level Security (RLS)**,
> não pelo sigilo da URL.

### `NEXT_PUBLIC_SUPABASE_ANON_KEY`

- **Onde:** frontend (navegador) **e** servidor.
- **O que é:** chave pública **"anon"** do projeto Supabase.
- **Onde obter:** **Project Settings → API**, campo **anon public key**.
- **Importante:** essa chave já é pública e de propósito. Ela **não
  pode** fazer alterações porque as permissões são controladas pelo RLS.

### `SUPABASE_SERVICE_ROLE_KEY`

- **Onde:** **somente servidor / scripts / ETL administrativo.**
- **O que é:** chave **"service_role"** do Supabase. Ignora o RLS e
  deve ser tratada como um segredo.
- **Onde obter:** **Project Settings → API**, campo **service_role key**
  (oculta por padrão; clique em **Show**).
- **Atenção:** **NUNCA** adicione esta chave a um arquivo de variáveis
  acessado pelo navegador. No Next.js, variáveis sem o prefixo
  `NEXT_PUBLIC_` não são expostas no client bundle. Basta **não**
  usar o prefixo.

### `NEXT_PUBLIC_SITE_URL`

- **Onde:** frontend e servidor.
- **O que é:** URL pública da aplicação, usada em redirecionamentos de
  autenticação (OAuth callback).
- **Ex. local:** `http://localhost:3000`
- **Ex. produção (Railway):** `https://<dominio-do-servico>.up.railway.app`

---

## 3. Arquivo `.env.example`

O arquivo [`.env.example`](./.env.example) contém as variáveis
prontos para copiar. Para configurar:

```bash
cp .env.example .env.local
```

Em seguida, preencha `.env.local` com os valores do seu projeto
Supabase (veja [SUPABASE.md](./SUPABASE.md)).

> **Nunca** commite o `.env.local`. Ele já está no `.gitignore`.

---

## 4. Configuração por ambiente

### Local (`dev`)

Crie o `.env.local` na raiz do projeto com `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` e, se quiser, `NEXT_PUBLIC_SITE_URL`.

- Sem as duas primeiras variáveis → roda em **demo** (dados fictícios).
- Com as duas primeiras → roda no **modo Supabase real**.

### Produção (Railway)

Em vez de arquivo, defina as variáveis no painel do Railway
(**Serviço → Variables**). Uma chave `NEXT_PUBLIC_*` definida no
Railway é embutida no build da aplicação.

O serviço Baileys usa o próprio conjunto de variáveis
([whatsapp-service/ENVIRONMENT.md](./whatsapp-service/ENVIRONMENT.md)).

Veja o passo a passo em [DEPLOY.md](./DEPLOY.md).

---

## 5. Lista de verificação

- [ ] `NEXT_PUBLIC_SUPABASE_URL` definida (ou deixada vazia para demo).
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY` definida (ou deixada vazia para demo).
- [ ] `SUPABASE_SERVICE_ROLE_KEY` definida **somente** para tarefas server-side.
- [ ] `NEXT_PUBLIC_SITE_URL` apontando para a URL pública do site.
- [ ] `.env.local` **não** está sendo commitado.
- [ ] Para produção, as variáveis estão definidas no Railway (por serviço).
