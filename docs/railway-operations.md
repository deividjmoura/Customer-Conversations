# Operação Railway: inventário, verificação e recomendação

> **Última verificação: 2026-12-02.** A conexão com Railway e Supabase foi
> consultada diretamente. Os três serviços do ambiente production estavam
> **online**, com zero réplicas em crash, zero alertas críticos/avisos e zero
> falhas recentes de deployment. Web e Baileys estavam no commit
> `a757c5b4`; o serviço de referência `conversations` permaneceu online,
> sem alteração nesta revisão. O volume persistente do Baileys permaneceu
> montado; nenhuma credencial ou sessão foi apagada.

## Serviços verificados

| Serviço | Estado na última verificação | Observações |
| --- | --- | --- |
| `customer-conversations-web` | Online | Deploy de produção concluído; sem falhas recentes. |
| `whatsapp-baileys` | Online | Uma réplica ativa; volume persistente montado; sem falhas recentes. |
| `conversations` | Online | Serviço de referência preservado, sem alteração nesta revisão. |

## Checklist de observabilidade contínua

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
2. consultar o histórico remoto e comparar com a seção **Status das migrations** em [SUPABASE.md](../SUPABASE.md). As migrations de schema `0001`, `0002`, `0004`–`0030` constavam aplicadas na última verificação; aplicar somente novas migrations pendentes, em ordem numérica, com backup confirmado. A seed `supabase/seed/demo.sql` fica fora da pasta de migrations e nunca deve ser aplicada em produção. Não usar `supabase db push` enquanto os IDs timestampados do histórico remoto não estiverem reconciliados com os nomes locais.
3. deploy do serviço Baileys mantendo `WHATSAPP_CONNECTION_ID` e o volume;
4. verificação `/health`, `/connections`, `/connections/<principal>/status`;
5. deploy do app web;
6. confirmação real do número principal e, depois, tentativa do segundo número;
7. nenhum número pareado = não declarar sucesso.

## IP do cliente e rate limit de autenticação (web)

- **Domínio verificado no Railway:** o serviço web possui somente o domínio gerado `customer-conversations-prod.up.railway.app`; não há custom domain cadastrado no serviço. Portanto, não há CDN externo configurado neste serviço pelo Railway.
- **Cabeçalho correto:** a documentação pública Railway recomenda `X-Real-IP`, sobrescrito pela borda HTTP pública. A plataforma não garante quantidade fixa de saltos em `X-Forwarded-For`; não definir `TRUSTED_PROXY_DEPTH=1/2` para esta topologia.
- **Configuração opcional:** `TRUST_RAILWAY_EDGE_HEADERS=1` habilita o uso de `X-Real-IP`. Só ativar quando o acesso à rota vier pela borda pública e os serviços no mesmo ambiente forem considerados confiáveis. Tráfego privado `*.railway.internal` não recebe sanitização dos cabeçalhos.
- **Configuração em produção após verificação:** `TRUST_RAILWAY_EDGE_HEADERS=1` está ativo no serviço web. A decisão foi baseada no domínio Railway gerado (sem custom domain/CDN externo cadastrado) e no fato de que os dois serviços do ambiente (`customer-conversations-web` e `whatsapp-baileys`) são serviços próprios e confiáveis. O app usa `X-Real-IP`; `TRUSTED_PROXY_DEPTH` permanece ausente. Tráfego privado `*.railway.internal` continua dentro do limite de confiança do ambiente.
- **Segredo obrigatório:** `SUPABASE_SERVICE_ROLE_KEY` precisa estar presente no serviço web (nunca como `NEXT_PUBLIC_*`), pois a RPC `consume_auth_rate_limit` é exclusiva de `service_role`; sem ela, `POST /api/auth/magic-link` responde `503` (fail-closed).
- **Proteção gratuita complementar:** avaliar limites gratuitos do Supabase Auth e controles de borda disponíveis no plano Railway; não presumir que exista WAF gratuito habilitado.


## Exclusão integral de organização (migration 0041)

Antes de usar **Configurações → Conta e perfil → Excluir organização e todas as contas**:

1. Aplique `0041_organization_account_deletion.sql` no Supabase de destino, depois de confirmar a migration no histórico remoto.
2. Publique o serviço Baileys com a rota autenticada `GET/POST /organizations/:id/purge`. O runtime consulta a RPC `list_whatsapp_connections_pending_deletion` no boot e não restaura conexões já marcadas para exclusão.
3. Publique o app web. A rota de exclusão verifica a capacidade do serviço Baileys antes de marcar a organização; se a versão nova do serviço ainda não estiver disponível, não inicia a exclusão.
4. Verifique o health do serviço e faça uma prévia de exclusão sem confirmar. Não use uma organização real como teste destrutivo.
5. A exclusão real é irreversível; referências cruzadas entre organizações bloqueiam a operação. Falhas parciais permanecem marcadas e podem ser retomadas pelo administrador iniciador.

A migration 0041 não remove dados durante sua aplicação: instala guardas de escrita, RPCs privilegiadas e o estado/job de exclusão. A remoção só começa após a confirmação explícita do administrador na aplicação.
