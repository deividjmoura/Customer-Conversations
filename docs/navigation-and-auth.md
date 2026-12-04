# Navegação e encerramento de sessão

## Histórico interno

O App Router do Next.js mantém o histórico de rotas e parâmetros internos
(por exemplo, seleção de conversa e escopo de conexões). A navegação interna
deve usar o router do Next.js, sem substituir indiscriminadamente entradas com
\`replaceState\`, para preservar Voltar e Avançar.

Diálogos usam a integração de histórico do componente compartilhado
\`Dialog\`:

- abrir um diálogo adiciona uma entrada associada à camada;
- Voltar fecha somente o diálogo superior;
- diálogos empilhados fecham na ordem inversa em que foram abertos;
- fechar pelo botão remove a entrada correspondente;
- confirmações que não devem criar uma entrada adicional podem usar
  \`historyAware={false}\`.

Os popovers e seletores são renderizados em portal no \`document.body\`, com
posicionamento fixo relativo ao gatilho. Isso evita recorte por
\`overflow:hidden\`, rolagem interna ou stacking contexts de modais.

## Voltar na tela principal

Quando o usuário está no dashboard e Voltar tenta sair da rota principal,
\`useDashboardBackGuard\` restaura a URL do dashboard e abre o diálogo:

- **Título:** Deseja sair do sistema?
- **Mensagem:** Ao sair, sua sessão será encerrada e será necessário fazer
  login novamente para acessar o sistema.
- **Permanecer no sistema:** fecha a confirmação e mantém a sessão ativa.
- **Sair da conta:** executa o logout real.

A guarda não intercepta cliques em links externos. Alterações de query dentro
de \`/dashboard\` continuam sob controle do App Router.

## Logout

A ação de saída executa \`POST /api/auth/logout\`; o Route Handler só
responde sucesso depois de \`supabase.auth.signOut()\` concluir sem erro. A
interface só redireciona para \`/login\` após HTTP 2xx. Se houver falha HTTP
ou de rede, permanece no dashboard, mantém o fluxo ativo e exibe aviso para
tentar novamente. A chamada local do cliente é apenas sincronização adicional;
não substitui a confirmação do servidor. O diálogo especial usa
\`historyAware={false}\` para não reintroduzir a entrada de histórico
que acabou de ser interceptada.

## Estado e formulários

O fechamento de um diálogo pelo histórico atualiza seu estado controlado pelo
componente pai; componentes que permanecem montados preservam o estado local.
Navegação de rota deve continuar usando o App Router para que o Next.js
restaure as entradas anteriores. Operações assíncronas não devem ser
consideradas canceladas só porque um diálogo foi fechado ou a rota mudou.
