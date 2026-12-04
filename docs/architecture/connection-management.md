# Arquitetura — gerenciamento de conexões WhatsApp

## Identidade e ownership

A identidade de segurança de uma conexão é sempre o UUID de
\`whatsapp_connections.id\`, combinado com \`organization_id\` nas operações
administrativas. O telefone é o identificador operacional visível. O campo
opcional \`display_name\` é exclusivamente um rótulo visual:

- não participa de autenticação, ownership, seleção de tenant ou autorização;
- não substitui UUID ou telefone;
- pode ser nulo; nesse caso, a interface usa o telefone como identificação;
- quando preenchido, a interface exibe nome e telefone juntos;
- tem limite de 80 caracteres.

## Cadastro de uma conexão

1. O administrador informa o telefone no painel.
2. A interface valida o formato básico e, para um número ainda não cadastrado,
   pergunta **“Qual nome deseja dar a esta conexão?”**.
3. A opção **Salvar nome** envia \`displayName\` junto com a solicitação de
   pareamento; **Continuar sem nome** omite o campo e mantém o telefone como
   rótulo padrão.
4. A rota \`POST /api/whatsapp/pairing\` exige a sessão e o papel admin,
   resolve a conexão por \`ensure_whatsapp_connection\` ou pelo UUID selecionado
   via \`register_whatsapp_connection\`, e só então chama a RPC de rename se
   houver nome.
5. A rota registra o aceite legal e solicita o código ao serviço Baileys
   escopado pelo UUID real.

## Renomeação

\`PATCH /api/whatsapp/connections/:id/rename\` chama
\`rename_whatsapp_connection(uuid,text)\`. A função é \`SECURITY DEFINER\`, mas
usa \`search_path = ''\`, valida \`auth.uid()\`, papel admin, organização e UUID,
trava a linha com \`FOR UPDATE\` e recusa conexões que já estejam em exclusão.
Somente \`authenticated\` recebe \`EXECUTE\`; não há grant geral de UPDATE na
tabela.

## Exclusão definitiva e retomada

A rota web executa preflight e valida sessão, tenant, papel, telefone e conexão
principal antes de marcar a intenção no banco e chamar o Baileys. O runtime
interrompe a sessão, drena operações pendentes, limpa credenciais e Storage,
remove os dados no PostgreSQL e verifica o resultado final.

A trava \`purgeRuns\` do runtime é local ao processo e serve apenas para
coalescer retries simultâneos do mesmo UUID e telefone. Um retry concorrente
aguarda a mesma Promise; telefone divergente é recusado. O estado persistente
de exclusão e a trilha de auditoria do PostgreSQL são a fonte de verdade.
Timeout HTTP não significa que o processo Baileys foi cancelado nem que a
purga terminou. Após falha parcial, o administrador retoma pela interface.
Nunca declarar sucesso antes da confirmação de todas as camadas.

## Multi-tenant

- Toda leitura e mutação de conexão usa UUID e tenant.
- A RPC de rename deriva a organização de \`auth.uid()\`; não aceita
  \`organization_id\` informado pelo navegador.
- Conexões de outras organizações resultam em \`connection_not_found\`.
- Conexões em exclusão não podem ser renomeadas, reconectadas ou pareadas.
- Testes de purga usam PostgreSQL descartável e filesystem temporário; Storage pode ser validado com Supabase local quando disponível ou mocks controlados. Nunca criar staging hospedado nem usar números reais de produção.

## Histórico de migrations

O histórico local contém dois arquivos distintos com prefixo \`0040\`, aplicados
no Supabase em versões timestampadas distintas. Preservar a ordem remota
documentada em [SUPABASE.md](../../SUPABASE.md). Não renumerar nem sobrescrever
migrations já aplicadas. A migration \`0043\` adiciona o rótulo visual e sua RPC;
ela permanece pendente até CI PostgreSQL aprovado, revisão do diff e aprovação do rollout nos serviços existentes.
