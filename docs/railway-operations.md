# Operação Railway: inventário, verificação e recomendação

> **Estado desta análise:** o ambiente em que esta entrega foi preparada **não
> tem credenciais do Railway** (`railway` CLI, `RAILWAY_TOKEN` ou acesso ao
> painel). Tudo abaixo descreve o procedimento verificável e os critérios de
> decisão; **nenhum serviço, domínio, volume ou dado foi alterado ou excluído**.

## Serviços conhecidos

| Serviço | Papel esperado | Ação nesta entrega |
| --- | --- | --- |
| `customer-conversations-web` | Aplicação Next.js | Nenhum deploy executado. Código novo no repositório. |
| `whatsapp-baileys` | Conector Baileys (sessões WhatsApp) | Nenhum deploy executado. Código novo no repositório. |
| `conversations` | Projeto de referência | **Não avaliado em produção** (sem acesso). Não foi modificado, implantado ou excluído. |

## Como confirmar o estado atual (requer acesso)

Para cada serviço, registrar capturas/valores de:

1. **Tráfego** — Railway → serviço → *Metrics*: requisições nas últimas 24h/7d; *Deployments*: horário do último deploy ativo; *Logs*: presença de acessos recentes.
2. **Domínio** — *Settings → Networking*: domínio gerado e/ou custom domain; conferir no DNS se o CNAME aponta para o Railway e se o host responde.
3. **Variáveis** — *Variables*: comparar com o serviço de referência; procurar URLs que apontem para ele.
4. **Volume** — *Volumes*: se existe volume montado (`/app/data`, `/data`) e quando foi escrito pela última vez.
5. **Banco** — variáveis `SUPABASE_URL`/`DATABASE_URL`: identificar a qual projeto Supabase o serviço se conecta (o mesmo do app atual ou um projeto separado).
6. **Dependências** — *Project → Usage* e busca por chamadas ao domínio do serviço nos logs dos outros dois serviços; conferir também secrets/`WHATSAPP_SERVICE_URL` dos outros serviços.

## Recomendação sobre `conversations`

Critérios para remoção segura (todos precisam ser verdadeiros):

- nenhuma requisição nos últimos 30 dias;
- nenhum domínio/custom domain ativo apontando para ele (ou domínio que ninguém usa);
- volume sem dados exclusivos (ou snapshot exportado antes);
- banco próprio vazio/inativo, ou sem dados que não existam também no projeto principal;
- nenhuma variável de outro serviço aponta para ele;
- nenhum deploy automático pendente que possa recriá-lo.

Se qualquer critério falhar, **manter**. O serviço só deve ser arquivado (primeiro
passo reversível) e, depois de um período de observação, excluído — nunca junto
com volumes sem backup.

Ação recomendada agora: **manter** o serviço `conversations` como referência e no
máximo reduzir seu consumo desligando-o (scale to zero), preservando volume,
domínio e variáveis. Exclusão só após a verificação acima, feita por quem tem
acesso ao painel.

## Checklist de deploy desta entrega

Seguir `whatsapp-service/docs/multi-session-rollout.md`:

1. backup do Supabase confirmado;
2. consultar o estado individual de `0001`–`0028` no projeto Supabase de destino e comparar com a seção **Status das migrations** em [SUPABASE.md](../SUPABASE.md). Aplicar somente o que estiver comprovadamente pendente, em ordem numérica, com backup confirmado; `0026` requer preflight de telefones duplicados e `0028` é pré-requisito do envio de texto atual. Não aplicar `0003_seed_demo.sql` em produção.
3. deploy do serviço Baileys mantendo `WHATSAPP_CONNECTION_ID` e o volume;
4. verificação `/health`, `/connections`, `/connections/<principal>/status`;
5. deploy do app web;
6. confirmação real do número principal e, depois, tentativa do segundo número;
7. nenhum número pareado = não declarar sucesso.
