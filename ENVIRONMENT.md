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

- **Onde:** **somente servidor / scripts administrativos** (`src/lib/supabase/admin.ts`).
- **O que é:** chave **"service_role"** do Supabase. Ignora o RLS e deve ser tratada como segredo estrito.
- **Uso no app web:** utilizada exclusivamente no backend para (1) chamar a RPC `public.consume_auth_rate_limit` em `POST /api/auth/magic-link` e (2) solicitar/executar a exclusão definitiva de conexão WhatsApp após validação completa sob RLS. Se estiver ausente no servidor, essas rotas falham fechado com `503`.
- **Onde obter:** **Project Settings → API**, campo **service_role key** (oculta por padrão; clique em **Show**).
- **Atenção:** **NUNCA** adicione esta chave a um arquivo de variáveis acessado pelo navegador e nunca utilize prefixo `NEXT_PUBLIC_`.

### `NEXT_PUBLIC_SITE_URL`

- **Onde:** frontend e servidor.
- **O que é:** URL pública da aplicação, usada em redirecionamentos de
  autenticação (callback PKCE `/auth/callback`).
- **Ex. local:** `http://localhost:3000`
- **Ex. produção (Railway):** `https://<dominio-do-servico>.up.railway.app`

### `AUTH_RATE_LIMIT_SECRET` *(opcional, somente servidor)*

- **Onde:** somente servidor (`src/lib/auth/rate-limit.ts`). Nunca use prefixo `NEXT_PUBLIC_`.
- **O que é:** chave secreta dedicada (mínimo recomendado de 32 caracteres aleatórios) para gerar digests `HMAC-SHA256` de e-mail e IP antes de consultar o rate limiter persistente no PostgreSQL (`public.consume_auth_rate_limit` / `private.auth_rate_limits`), evitando armazenar e-mails ou IPs em texto puro.
- **Padrão:** se omitida, o servidor deriva uma chave isolada por domínio a partir de segredo disponível no runtime.

### `TRUST_RAILWAY_EDGE_HEADERS`, `TRUST_CLOUDFLARE_HEADERS` e `TRUSTED_PROXY_DEPTH` *(opcionais, somente servidor)*

- **Railway:** a documentação pública recomenda `X-Real-IP` para o IP remoto; a borda HTTP pública sobrescreve esse cabeçalho. Defina `TRUST_RAILWAY_EDGE_HEADERS=1` somente após confirmar que o tráfego chega pela borda pública Railway e que os serviços no mesmo ambiente são confiáveis. Chamadas por `*.railway.internal` não passam pela sanitização da borda.
- **Não use `TRUSTED_PROXY_DEPTH` para presumir a topologia Railway:** a plataforma não garante uma quantidade fixa de saltos em `X-Forwarded-For`. O parâmetro permanece disponível apenas para outros proxies cuja cadeia e comportamento tenham sido verificados.
- **Cloudflare:** `TRUST_CLOUDFLARE_HEADERS=1` só deve ser usado se a origem aceitar tráfego exclusivamente pela borda autenticada da Cloudflare e a cadeia IPv4 estiver validada.
- **Sem configuração confiável:** o sistema ignora cabeçalhos de IP e aplica apenas o limite individual por e-mail (`60s` de cooldown + `5` envios / `15 min`), sem bucket global compartilhado. Em produção aberta, complemente com limites do provedor SMTP/Supabase Auth e controles gratuitos disponíveis na borda.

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
