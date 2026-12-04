# Navegação mobile e acesso

**Atualizado:** 2026-12-03

## Sair da conta no celular

A sessão pode ser encerrada sem depender da gaveta lateral:

- Na tela mobile do quadro, a barra superior oferece a ação **Sair**.
- Durante uma conversa aberta, o cabeçalho da conversa também oferece **Sair da conta**.
- A ação reutiliza o fluxo autenticado existente: desativa os listeners locais, fecha notificações ativas, solicita logout ao servidor, encerra a sessão Supabase no cliente e redireciona para `/login`.
- A ação equivalente continua disponível na gaveta de navegação mobile e no dock desktop.

## Tela de entrada e cadastro

- O link **Visão geral** foi removido da área de acesso para evitar competição com o conteúdo principal em telas estreitas.
- O alternador de tema permanece no canto superior.
- Em viewports mobile, a área principal usa menos espaço superior e o cartão de acesso sobe, mantendo espaçamento adicional em telas maiores.

## Exclusão de conta

A exclusão integral de conta/organização é diferente da exclusão individual de uma conexão WhatsApp. Ela exige confirmação explícita e fluxo server-side próprio, inclusive para tratar a conexão principal protegida e as sessões persistidas no serviço Baileys. Não se deve simular exclusão integral removendo somente o perfil, desconectando números ou reaproveitando a purga individual de conexão.
