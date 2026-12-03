# E-mail Transacional de Acesso e Status do SMTP

Este documento registra a especificação dos templates de autenticação por e-mail do **Customer Conversations**, como aplicá-los no Supabase Auth e o diagnóstico real do serviço de envio SMTP.

---

## 1. Fluxo e arquivos de template

A autenticação utiliza **exclusivamente e-mail com link mágico de uso único** (`signInWithOtp` + callback PKCE em `/auth/callback`).

Quando o usuário informa o e-mail em `/cadastro` (`shouldCreateUser: true`) ou `/login` (`shouldCreateUser: false`), o Supabase Auth dispara um de dois templates conforme o estado do endereço:

| Gatilho no Supabase Auth | HTML responsivo | Versão em texto puro | Variável utilizada |
| --- | --- | --- | --- |
| **Magic Link** (usuário já confirmado) | `supabase/templates/magic-link.html` | `supabase/templates/magic-link.txt` | `{{ .ConfirmationURL }}` |
| **Confirm signup** (primeira confirmação de e-mail) | `supabase/templates/confirm-signup.html` | `supabase/templates/confirm-signup.txt` | `{{ .ConfirmationURL }}` |

### Garantias do template

- **Assunto configurado:** `Seu acesso ao Customer Conversations`
- **Nome do remetente exibido:** `Customer Conversations`
- **Sem mistura de variáveis:** usa exclusivamente `{{ .ConfirmationURL }}` (não mistura `{{ .Token }}` nem variáveis de redefinição de senha).
- **Zero rastreamento:** não há pixel de abertura, imagens remotas, scripts, publicidade nem links externos desnecessários.
- **Acessibilidade e responsividade:** layout fluido com `max-width: 540px`, contraste escuro sobre superfície clara (`#10201B` em `#FFFFFF`), botão principal em largura total em telas até `600px` e link alternativo em bloco monoespaçado para cópia manual.
- **Identificação do fornecedor no rodapé:**
  - `69.987.201 DEIVID DE JESUS DE MOURA`
  - `CNPJ 69.987.201/0001-20`
  - `servicosdegestaoqradmin@gmail.com`

---

## 2. Status real do SMTP (auditoria de infraestrutura)

> **Status atual:** **SMTP personalizado NÃO configurado no repositório/projeto auditado.** O envio transacional em produção ainda depende de configuração externa no painel do Supabase Auth e de domínio próprio autenticado. **Não foi executado disparo para caixa real de produção nesta entrega**, pois o ambiente de desenvolvimento/CI não expõe credenciais do projeto Supabase nem servidor SMTP autorizado.

### O que foi verificado no código e na configuração

1. Não há biblioteca de envio direto de e-mail (`nodemailer`, `resend`, `@aws-sdk/client-ses`, `postmark`) nem variáveis `SMTP_*` em `.env.example`, `ENVIRONMENT.md`, `package.json` ou `whatsapp-service/package.json`.
2. O envio de links mágicos é responsabilidade direta do **Supabase Auth (GoTrue)**.
3. Sem SMTP customizado, o provedor padrão interno do Supabase aplica limite severo (tipicamente ~2 a 4 mensagens/hora, destinado apenas a testes iniciais) e não utiliza domínio próprio do fornecedor.
4. Nenhum endereço `no-reply@...` foi inventado ou fixado em código, pois o domínio institucional próprio ainda consta como `[CONFIRMAR COM O TITULAR]`.

---

## 3. O que falta para habilitar SMTP personalizado em produção

Antes de liberar o auto-cadastro para clientes reais, conclua e valide as etapas abaixo:

1. **Definir domínio próprio oficial (`[CONFIRMAR COM O TITULAR]`):**
   Escolher o domínio institucional sob titularidade do fornecedor para envio transacional.
2. **Contratar provedor SMTP transacional:**
   Configurar serviço dedicado (por exemplo, Amazon SES, Postmark, Resend SMTP ou Mailgun) vinculado ao domínio escolhido.
3. **Autenticar DNS do domínio (`SPF`, `DKIM` e `DMARC`):**
   - **SPF (`TXT` na raiz `@` ou subdomínio de envio):** autorizar explicitamente apenas o provedor SMTP contratado (exemplo ilustrativo: `v=spf1 include:<host-spf-do-provedor> -all`, nunca inventando hosts não contratados);
   - **DKIM (`CNAME` ou `TXT` nos seletores `<seletor>._domainkey`):** publicar as chaves públicas assinadoras geradas pelo provedor SMTP e confirmar status *Verified*;
   - **DMARC (`TXT` em `_dmarc.<dominio>`):** publicar política alinhada ao domínio remetente (por exemplo, iniciando em monitoramento `v=DMARC1; p=quarantine; adkim=s; aspf=s; pct=100` e evoluindo para `p=reject` após validação de alinhamento).
4. **Confirmar domínio canônico dos links de autenticação (`{{ .ConfirmationURL }}`):**
   - Em produção (`NODE_ENV=production`), a aplicação exige `NEXT_PUBLIC_SITE_URL` configurada com `https://` e **nunca** deriva o link mágico a partir de cabeçalhos `Host`/`X-Forwarded-Host` da requisição (prevenindo *Host Header Poisoning*);
   - No Supabase Dashboard (**Authentication → URL Configuration**), `Site URL` deve corresponder exatamente a `NEXT_PUBLIC_SITE_URL` e `Redirect URLs` deve listar explicitamente `https://<dominio-producao>/auth/callback` (sem curingas abertos).
5. **Configurar SMTP no Supabase Dashboard:**
   Em **Authentication → SMTP Settings**:
   - Habilitar **Enable Custom SMTP**;
   - Definir **Sender name** como `Customer Conversations`;
   - Definir **Sender email** somente com o endereço efetivamente autorizado e verificado no provedor SMTP (nunca usar endereço não verificado);
   - Ajustar `Minimum interval between emails being sent` (recomendado `60` segundos, alinhado ao cooldown da aplicação) e expiração do OTP/Magic Link (recomendado `900` a `3600` segundos, uso único).
6. **Aplicar os templates no Supabase Dashboard:**
   Em **Authentication → Email Templates**:
   - Aba **Confirm signup**: definir Subject `Seu acesso ao Customer Conversations` e colar `supabase/templates/confirm-signup.html`.
   - Aba **Magic Link**: definir Subject `Seu acesso ao Customer Conversations` e colar `supabase/templates/magic-link.html`.
7. **Configurar URLs permitidas:**
   Em **Authentication → URL Configuration**:
   - **Site URL:** URL HTTPS canônica de produção;
   - **Redirect URLs:** adicionar `https://<dominio-producao>/auth/callback` (e `http://localhost:3000/auth/callback` apenas em projeto de desenvolvimento).
8. **Executar teste real de homologação antes do lançamento:**
   - Solicitar cadastro em `/cadastro` com caixa real de teste controlada;
   - Confirmar recebimento na caixa de entrada (não spam) e inspecionar cabeçalhos `SPF=PASS`, `DKIM=PASS`, `DMARC=PASS`;
   - Validar layout em cliente web e celular;
   - Clicar em **Acessar minha conta**, verificar redirecionamento para `/dashboard`, criação única da organização pós-confirmação e falha controlada ao clicar uma segunda vez no mesmo link.
