# Deploy — Railway

> **Produção roda no Railway.** O banco, autenticação e Realtime ficam no
> Supabase.

## Serviços

| Serviço (Railway) | Papel | Diretório |
| --- | --- | --- |
| `customer-conversations-web` | Aplicação Next.js (painel) | raiz do repositório |
| `whatsapp-baileys` | Conector Baileys multi-sessão | `whatsapp-service/` |

## Fluxo de deploy (ordem obrigatória)

1. **Validação sem ambiente hospedado adicional** — confira o histórico remoto e a seção “Status das
   migrations” de [SUPABASE.md](./SUPABASE.md). Valide migrations em PostgreSQL 16 descartável
   (Docker local e/ou GitHub Actions), incluindo ordem, RLS, grants e auditorias multi-tenant.
   Use Supabase CLI/local Storage somente quando disponível, sem criar projetos hospedados.
   Preserve as duas migrations locais com prefixo `0040` na ordem timestampada remota; nunca
   renumere ou sobrescreva o histórico. Não execute `supabase db push` enquanto os
   IDs timestampados não estiverem reconciliados. A seed `supabase/seed/demo.sql`
   nunca faz parte do deploy nem deve ser executada em produção. Se uma validação exigir
   infraestrutura paga, interrompa apenas essa etapa e registre a alternativa gratuita.
2. **Serviço Baileys** — deploy mantendo `WHATSAPP_CONNECTION_ID` e o volume
   `whatsapp-auth` intactos (a sessão do número principal mora na raiz do
   volume). Passo a passo, variáveis e rollback em
   [whatsapp-service/docs/multi-session-rollout.md](./whatsapp-service/docs/multi-session-rollout.md).
3. **Aplicação web** — deploy do `customer-conversations-web`.
4. **Verificação** — `/health` do Baileys, painel autenticado, estados das
   conexões e envio controlado (se aplicável). Nenhum número pareado sem
   pareamento real não constitui verificação de sucesso.

## Variáveis de ambiente

Defina no painel do Railway (cada serviço com o seu escopo) — lista completa e
exemplos em [ENVIRONMENT.md](./ENVIRONMENT.md) (web) e
[whatsapp-service/ENVIRONMENT.md](./whatsapp-service/ENVIRONMENT.md) (Baileys).
`WHATSAPP_SERVICE_TOKEN` (web) e `WHATSAPP_PAIRING_TOKEN` (Baileys) precisam
ter **o mesmo valor**.

## Domínio

1. Railway → serviço web → **Settings → Networking**: domínio gerado e/ou
   domínio personalizado.
2. Atualize `NEXT_PUBLIC_SITE_URL` para o domínio público.
3. Supabase → **Authentication → URL Configuration**: inclua o domínio nas
   Redirect URLs.

## Checklist de deploy

- [ ] Migration validada em PostgreSQL 16 descartável e CI aprovado no SHA exato; Storage validado localmente ou com mocks controlados, sem dados reais.
- [ ] Migrations novas aplicadas no Supabase (status conferido em SUPABASE.md).
- [ ] Backup do Supabase confirmado.
- [ ] Deploy do Baileys com `WHATSAPP_CONNECTION_ID` e volume preservados.
- [ ] `/health` e `/connections` respondendo no Baileys.
- [ ] Deploy do web com variáveis atualizadas (`SUPABASE_SERVICE_ROLE_KEY` server-side para rate limit/purga e, após confirmar topologia de borda no Railway, `TRUSTED_PROXY_DEPTH`).
- [ ] Login/cadastro por link mágico, páginas jurídicas públicas (`/privacidade`, `/termos`, `/uso-aceitavel`, `/seguranca`, `/dpa`, `/consentimento-whatsapp`, `/contato`), lista de conversas e estados de conexão verificados no painel.
- [ ] Templates de `supabase/templates/` e SMTP personalizado verificados conforme [docs/auth-email-and-smtp.md](./docs/auth-email-and-smtp.md).
- [ ] `NEXT_PUBLIC_SITE_URL` apontando para o domínio real.

## Rollback

Railway mantém o histórico de deployments por serviço: faça redeploy da
versão anterior do serviço afetado. Migrações são aditivas por política do
projeto; se uma migration nova precisar ser revertida, trate caso a caso com
uma migration de correção (nunca editando uma já aplicada).

## Operação

Inventário, verificação de tráfego/volume/variáveis e critérios de decisão
sobre serviços: [docs/railway-operations.md](./docs/railway-operations.md).
