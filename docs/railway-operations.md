# Operação Railway: inventário, verificação e recomendação

> **Última verificação: 2026-12-04.** Railway e Supabase foram consultados
> diretamente. Os serviços relevantes de produção `customer-conversations-web`
> e `whatsapp-baileys` estavam **online**, com deployments bem-sucedidos; o
> volume persistente do Baileys permanecia montado em `/app/data`. O serviço
> de referência `conversations` foi preservado. Nenhuma credencial, sessão,
> conexão ou conta real foi apagada durante esta auditoria.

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

Seguir `whatsapp-service/docs/multi-session-rollout.md` e [DEPLOY.md](../DEPLOY.md):

1. confirmar o caminho de recuperação com os recursos já contratados; se backup pontual não estiver incluído no plano atual, não contratar upgrade — para migrations aditivas, reverter o app mantendo o schema;
2. reconciliar o histórico timestampado e os arquivos locais conforme [SUPABASE.md](../SUPABASE.md); preservar as duas migrations locais `0040` sem renumerar;
3. validar a migration `0043_whatsapp_connection_display_name.sql` em PostgreSQL 17 descartável (Docker local e/ou GitHub Actions), com auditoria de ordem, grants, RLS e isolamento multi-tenant;
4. testar limpeza de sessão/filesystem e Storage com fixtures artificiais, filesystem temporário, Supabase local quando disponível ou mocks controlados; nunca usar conexões reais de produção;
5. após CI aprovado no SHA atual, revisão do diff e merge, aplicar a migration pelo procedimento já existente no projeto Supabase atual;
6. deploy do serviço Baileys mantendo `WHATSAPP_CONNECTION_ID` e o volume;
7. verificar `/health`, `/connections`, `/connections/<principal>/status`;
8. deploy do app web;
9. confirmar os fluxos de nome, rename, navegação e exclusão sem executar purga real em produção.

**Regra de custo zero:** não criar branch Supabase paga, projeto Railway, staging hospedado ou segunda infraestrutura. Se a validação de Storage local não estiver disponível, registrar a limitação e manter mocks controlados; não contornar isso com testes destrutivos em produção.

## Publicação verificada — 2026-12-04

- PR #116 mergeada em `5f9b6af9ad546d00b5d085297551681764a344c3`.
- Migration 0043 aplicada no Supabase existente como versão remota `20261204125357`; PostgreSQL 17.12, coluna e RPC presentes, `anon` sem EXECUTE.
- `customer-conversations-web`: deployment `426d76dc-0002-4bc2-92bc-972ca79117f3`, SUCCESS, commit `5f9b6af9ad546d00b5d085297551681764a344c3`; Next.js iniciou e registrou `Ready`.
- `whatsapp-baileys`: deployment `7202b1b0-4905-4596-a437-337cb57cb883`, SUCCESS, mesmo commit; health check Railway aprovado e volume `whatsapp-auth` mantido em `/app/data`.
- Estado Railway pós-deploy: dois serviços online, 1 réplica em execução cada, zero crashes, zero falhas recentes e zero alertas de serviço.
- Logs Baileys exibiram mensagens informativas `WhatsApp media download failed` / `persistence deferred; original event retained` tanto no deployment anterior quanto no novo. O padrão antecede a publicação e não aparece como log `error`; manter investigação separada, sem teste destrutivo em conexões reais.
- A interface autenticada não foi exercitada com conta real nem com nova conexão WhatsApp; a verificação pós-deploy limitou-se a status, inicialização, migration, permissões e logs.

**Recuperação:** migration 0043 é aditiva. Em eventual rollback do app, manter coluna e função; não remover schema nem dados.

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


## Recuperação de exclusão WhatsApp após timeout

- A web pode encerrar a espera antes de o Baileys concluir a purga. Não interpretar timeout HTTP como cancelamento ou sucesso.
- O runtime compartilha a mesma operação para retries concorrentes com o mesmo UUID e telefone; retries não devem disparar uma segunda purga simultânea.
- O estado persistente do PostgreSQL é a fonte de verdade. Após reinicialização, o administrador deve poder retomar a purga; a trava em memória não substitui o estado persistente.
- Monitorar logs dos dois serviços por \`connectionId\`, \`purge\`, \`timeout\`, \`storage\` e \`purge_in_progress\`, sem registrar telefone, credenciais, tokens ou conteúdo de mensagens.
- Não remover o volume persistente nem limpar diretórios manualmente como workaround.


## Diagnóstico e correção de lentidão na entrada — 2026-12-04

- Os registros HTTP do Railway mostraram respostas de `GET /dashboard` frequentemente entre 10 e 13 segundos, com picos acima de 30 segundos. Os registros repetiam-se aproximadamente a cada 20 segundos.
- A aplicação web está implantada na região US East (`iad`); o projeto Supabase está em São Paulo (`sa-east-1`). A documentação atual do Railway lista quatro regiões de deploy (US West, US East, EU West e Southeast Asia), sem região de São Paulo. Portanto, não foi feita uma mudança de região nem uma alteração de infraestrutura.
- Os logs do Postgres registraram `canceling statement due to statement timeout` na consulta de `conversation_summaries`. A view executava três subconsultas correlacionadas por conversa: contagem de todas as mensagens, conteúdo da última mensagem e tipo da última mensagem.
- Com RLS e 402 conversas, o plano de execução da view consumiu cerca de 24.000 blocos de buffer e levou aproximadamente 1,2 s na amostra. Uma consulta equivalente com `conversations`, relacionamentos e um único `LEFT JOIN LATERAL` da mensagem mais recente levou aproximadamente 12 ms e consumiu cerca de 3.000 blocos de buffer na amostra. Os valores são medições pontuais, não uma garantia de latência de rede.
- A aplicação passa a consultar a tabela de conversas com os relacionamentos necessários e limita a relação de mensagens ao último registro. A contagem total, usada somente no perfil, é feita sob demanda e protegida por validação de conexão + RLS.
- O refresh integral de fallback permanece disponível quando Realtime não está inscrito; com os canais ativos, deixa de gerar uma requisição integral periódica a cada 20 segundos.
- Nenhuma migration, política RLS, autenticação, integração, variável Railway ou arquivo de `whatsapp-service/` foi alterado. A validação pós-publicação deve comparar novamente a duração de `/dashboard`, erros `57014` e disponibilidade dos dois canais Realtime.
