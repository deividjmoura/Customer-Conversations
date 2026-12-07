# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato baseia-se em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Fixed
- Seleção múltipla (marcar lidas em lote): falhas parciais não deixam conversas como lidas sem terem sido atualizadas — os contadores das que falharam são revertidos e o modo de seleção permanece com elas para retificação, sem perder a capacidade de corrigir.
- Exclusão individual de conexão: preserva todos os aceites imutáveis de pareamento ao desvincular a conexão, sem colisão com a unicidade dos aceites de conta.
- Persiste status de entrega com progressão monotônica, registra atualizações em WAL recuperável e reconcilia ecos do WhatsApp para envios de texto com resultado incerto sem retransmissão. A chave idempotente de mídia também é mantida ao recarregar a conversa.
- Encerra retries de mídia histórica definitivamente indisponível após 404/reupload NOT_FOUND, mantendo falhas transitórias no WAL para recuperação.
- Recuperação de mídia WhatsApp: desembrulha completamente os payloads aninhados do Baileys (viewOnceMessageV2Extension, deviceSentMessage) e encerra o retry de mídia comprovadamente indisponível (chave ausente, NOT_FOUND, DECRYPTION_ERROR ou 404 histórico após reupload), sem prender a fila com itens irrecuperáveis.
- Adiciona exportação manual criptografada do PostgreSQL e do volume WhatsApp existente, com Storage opcional, hashes SHA-256 e verificação local; não cria infraestrutura nem executa backup automaticamente.
- Otimiza o carregamento inicial do dashboard: paraleliza metadados, elimina a consulta adicional de vínculos de etiquetas, preserva a faixa efetiva padrão de até 1.000 conversas do PostgREST e reduz o trabalho de SSR com renderização progressiva da lista lateral.
- Evita renovar/verificar o mesmo refresh token duas vezes em chamadas de API: o middleware deixa a autenticação para o Route Handler, que já valida sessão e CSRF.

### Fixed
- Nomes de contatos diretos: além de contatos e chats, o serviço aproveita o pushName/nome comercial verificado das mensagens recebidas em conversas individuais; a sincronização é executada em segundo plano para não atrasar a persistência da mensagem e ignora grupos, transmissões e mensagens enviadas pela própria conta.
- Inicialização Baileys: quando a listagem do banco contém outras conexões, não restaura nem tenta proteger uma sessão legada cujo ID não aparece nela; evita sockets órfãos e chamadas repetidas de status para IDs removidos, preservando o fallback legado se a lista estiver vazia/indisponível.
- Mensagens em tempo real: elimina a assinatura duplicada por conversa e atualizações completas do dashboard a cada mensagem; o canal global atualiza o histórico aberto e a prévia localmente, deixando o refresh completo para mudanças de metadados e novas conversas.
- Histórico em segundo plano: reconciliação agora é deduplicada, ocorre em intervalo maior e mantém as mensagens já visíveis; falhas de atualização não substituem o histórico carregado por tela de erro.
- Nomes de contatos: o Baileys agora aproveita Conversation.name/displayName de messaging-history.set, chats.upsert e chats.update, além dos eventos contacts.*; nomes sincronizados notificam o dashboard pela atualização da conversa associada, sem sobrescrever nomes manuais.
- Cabeçalho da conversa: remove ações redundantes de sair, galeria/atalho para o perfil, menu de três pontos e alternância de divisão; mantém a identidade clicável, o botão Voltar e somente a pesquisa nas ações à direita.
- Nomes de contatos: corrige a resolução na consulta otimizada da caixa de entrada; conversas individuais priorizam o nome salvo em `customers`, grupos/transmissões priorizam o título do chat e valores vazios/genéricos não escondem o nome real nem o telefone formatado.
- Entrada do painel: substitui a view de resumo por uma consulta RLS com relacionamentos e somente a última mensagem por conversa; a contagem total de mensagens agora é carregada sob demanda ao abrir o perfil do contato.
- Contagem do perfil: consulta somente o total da conversa selecionada, com validação da conexão e RLS, sem varrer as mensagens de todas as conversas na entrada do painel.
- Perfil do contato: suspende e desfoca o compositor enquanto as informações estão abertas, sem reabrir o teclado ao fechar o perfil; o foco automático continua restrito à abertura/ativação de uma conversa.
- Listas de Mídia, Links e Documentos no perfil passam a ter rolagem horizontal própria, responsiva e contida, preservando abertura e visualização dos itens.
- Botão **Arquivadas** restaurado no cabeçalho mobile da caixa de conversas, com alternância para a caixa de entrada e estado acessível; o dock desktop existente permanece inalterado.
- Transição de Configurações para Gerenciar conexões: remove a entrada de histórico do modal pai de forma síncrona, sem emitir `popstate` que feche o modal recém-aberto; o botão Voltar continua funcionando nos dois diálogos.
- Recuperação de anexos expirados na Baileys 7.0.0: lê `Boom.output.statusCode` para acionar reupload em 404/410 e, em 403, somente quando o parâmetro de expiração `oe` do URL efetivamente solicitado já venceu.
- Diagnósticos repetidos de falha de mídia/persistência são limitados por conexão e categoria, com contagem de eventos suprimidos, evitando que uma sincronização histórica esgote o limite de logs do Railway.

### Added
- Cobertura de UI para grupos e listas de transmissão no inbox: classificação (`@g.us`/`@broadcast`), rótulos "Grupo"/"Transmissão", filtro da aba Grupos e garantia de que nenhum telefone E.164 é inventado para chats coletivos.
- Seleção múltipla de conversas na lista lateral (pressione e segure ou o atalho "Selecionar") e ação "Marcar como lidas" em lote, atualizando os indicadores sem recarregar a página; o Quadro (Kanban) ganha um retorno visível à caixa de conversas em desktop e mobile.
- Confirmações de leitura (read receipts) opcionais por conexão, desligadas por padrão: uma tomada na lista de conexões ativa o envio da confirmação de leitura ao WhatsApp quando uma conversa é aberta no painel. A leitura interna funciona independentemente; enquanto a opção está desligada, nada é enviado.
- Indicadores acessíveis e animados durante o carregamento inicial do painel e do histórico de mensagens, com texto explícito de carregamento.
- Testes locais HTTP da implementação instalada da Baileys para 404, 410, 403 expirado, 403 não expirado e 500; sem sessão WhatsApp, conta ou dados reais.
- WAL criptografado preserva `Uint8Array` como bytes Base64 e recupera objetos numéricos legados somente no campo `mediaKey` de 32 bytes; logs distinguem `DECRYPTION_ERROR` e o formato/tamanho da chave sem expor seu conteúdo.
- `mediaKey` em Base64/Base64url canônico de 32 bytes é normalizado para Buffer no write/read do WAL; strings inválidas não são convertidas.
- Rate limiter unitário para logs de persistência e mídia, com janela de 60 segundos e mapa limitado a 500 chaves.

- Retry de exclusão que chega enquanto a primeira purga ainda está em execução agora acompanha a mesma Promise, evitando `purge_in_progress` e execução destrutiva duplicada após timeout HTTP.
- Voltar no dashboard pede confirmação antes de encerrar a sessão; o servidor precisa confirmar o signOut, e falhas mantêm o usuário na aplicação com aviso em vez de simular logout.
- Exclusão integral da organização: limpa os aceites legais pertencentes à própria organização antes da FK `ON DELETE SET NULL` da conexão, evitando que o bloqueio de escrita do tenant interrompa a purga; exclusão individual continua preservando o histórico de aceite.

- Nome visual opcional por conexão WhatsApp, com diálogo no cadastro, renomeação administrativa e exibição conjunta de nome + telefone; migration aditiva `0043_whatsapp_connection_display_name.sql`.
- Ação acessível para copiar a identificação exata nos diálogos de exclusão de conexão e de organização, com fallback quando Clipboard API não está disponível.
- Documentação de arquitetura de gerenciamento de conexões e navegação/encerramento de sessão.
- Fluxo de cadastro (`/cadastro`) e login (`/login`) exclusivamente por e-mail via link mágico no Supabase Auth, com estados de envio, reenvio com contagem regressiva, link expirado e alternância clara entre criar conta e entrar.
- Migration `0040_email_auth_provisioning_and_consents.sql` com provisionamento transacional pós-confirmação de e-mail (`provision_authenticated_account`), rastreamento de proprietário inicial (`organizations.owner_user_id`), convites por organização (`organization_invitations`), trilha auditável de aceites legais (`legal_acceptances`) e rate limit persistente e compartilhado no PostgreSQL (`private.auth_rate_limits` + `consume_auth_rate_limit`).
- Templates transacionais responsivos em HTML e texto puro (`supabase/templates/magic-link.{html,txt}` e `supabase/templates/confirm-signup.{html,txt}`) com identidade visual do produto, rodapé institucional do fornecedor e guia técnico de SMTP (`docs/auth-email-and-smtp.md`).
- Rotas públicas estáveis para documentos jurídicos e institucionais (`/privacidade`, `/termos`, `/uso-aceitavel`, `/seguranca`, `/dpa`, `/retencao-e-exclusao`, `/consentimento-whatsapp`, `/resposta-a-incidentes` e `/contato`) e rodapé acessível em `/login`, `/cadastro` e `/bem-vindo`.
- Guia de contribuição, manutenção de changelog e processo formal de release em `CONTRIBUTING.md`, além da suíte PostgreSQL 17 `supabase/rls-audit/auth-provisioning-audit.mjs`.
- Exclusão definitiva de conexão WhatsApp em *Gerenciar conexões* ("Excluir permanentemente"): preflight com contagens e bloqueios explicados, confirmação pelo telefone completo e ciência explícita, resultado por camada e retomada segura de falhas parciais.
- Migration `0039_whatsapp_connection_purge.sql` com marca de exclusão, auditoria sem dados pessoais, preflight somente leitura (admin) e RPCs `service_role` de solicitação, estado, listagem de mídia, purga atômica e registro da conexão principal; serviço Baileys ganha `POST /connections/:id/purge`.
- Cliente administrativo Supabase exclusivo do servidor (`src/lib/supabase/admin.ts`), usado estritamente pela rota de exclusão definitiva de conexão e pelo consumo server-side de `consume_auth_rate_limit`.
- Documentação `docs/whatsapp-connection-purge.md` e auditoria PostgreSQL `connection-purge-audit.mjs` no CI e em `npm run test:db`.

- **Responder mensagens com quote visual (#144):** o painel ganha o botão **Responder** ao hover/foco de cada mensagem (desktop) e visível por toque (mobile), com rótulo acessível; o compositor mostra a referência citada (autor + trecho) com cancelamento, e o envio cita a mensagem original via `quotedMessage` do Baileys (`sendMessage` com `options.quoted`). A citação é validada server-side (RPC `authorize_message_reply_reference` sob a organização/conversa) e o vínculo é persistido em `replied_to_message_id` via migration `0048_message_reply.sql` e RPC `mark_baileys_message_replied`. Não regressão do encaminhar existente; mensagens sem metadados de citação enviam sem quote (não inventa referências). Branch `arena/20f255aa-customer-conversations`.

- **Excluir mensagens do painel (exclusão local, #155/#145):** cada mensagem ganha a ação **Excluir** (hover/foco em desktop, toque em mobile) com diálogo de confirmação que informa o escopo real — **apenas local**, a mensagem permanece no WhatsApp. O Baileys 7.0.0 não expõe exclusão de mensagens (nem para-mim, nem para-todos), portanto a ação oculta a mensagem do painel via marcador `locally_deleted_at` (migration `0049_message_local_delete.sql`), preservando o registro e a auditora (não é `DELETE` físico, nem revogação). Validação server-side via RPC `locally_delete_message` sob a organização/conversa; `DELETE /api/conversations/[id]/messages/[messageId]` retorna o escopo `{local_only:true, whatsapp_revoked:false}`. Estado de falha/expirado e multi-tenant isolados por testes. Branch `arena/20f255aa-customer-conversations`.

### Changed
- O fallback de atualização integral do painel foi reduzido de 20 para 60 segundos e só roda com a aba visível; eventos Realtime continuam atualizando a interface imediatamente.
- Diálogos participam do histórico nativo do navegador; seletores e menus usam portal e posicionamento fixo para não serem cortados por contêineres com overflow ou pela viewport mobile.
- Inventário do Supabase documenta explicitamente as duas migrations locais `0040` distintas e sua ordem timestampada; a migration `0043` foi validada no PostgreSQL 17 descartável do CI e aplicada em produção em 2026-12-04 (versão remota `20261204125357`).
- Documentação de deploy e testes alinhada à política de orçamento zero: PostgreSQL descartável, GitHub Actions e Supabase local/mocks, sem exigir staging hospedado.
- Revisão integral dos documentos de `docs/legal/` (`v0.2-draft`) com identificação empresarial oficial do fornecedor (`69.987.201 DEIVID DE JESUS DE MOURA`, CNPJ `69.987.201/0001-20`), distinção entre Fornecedor (Operador/Controlador independente da conta) e Empresa Cliente (Controladora do tenant), inventário real de cookies/armazenamento local, purga definitiva de conexões e transparência sobre o conector não oficial Baileys.
- Modal administrativo de conexão WhatsApp e rota `POST /api/whatsapp/pairing` passam a exigir confirmação explícita de titularidade/autorização do número e ciência sobre a integração Baileys antes da geração do código de pareamento.
- Callback `GET /auth/callback` valida códigos de erro e expiração de link mágico, suporta troca PKCE e verificação `token_hash`, encerra a sessão em falhas de provisionamento/convite (sem falso login bem-sucedido) e preserva redirecionamentos seguros da mesma origem canônica.
- A rota de exclusão definitiva confere organização, papel admin e telefone sob RLS e só então chama a RPC de solicitação pelo cliente administrativo, enviando o admin da sessão e a principal da configuração do servidor; o serviço Baileys registra a principal no banco no boot e antes de cada purga.
- Conexão com exclusão pendente fica travada: some da restauração no boot, recusa reconexão/reset/pareamento/envio e mostra a etiqueta "Exclusão pendente"; `send_outbound_message`/`send_outbound_target` e `list_baileys_connections` recriadas com esse filtro.

### Removed
- Autenticação por senha (`signInWithPassword` e campo de senha na tela de login) substituída integralmente pelo acesso sem senha por e-mail.

### Security
- A RPC `rename_whatsapp_connection` exige usuário autenticado, papel admin, UUID da conexão e `organization_id` da mesma organização; o nome nunca é usado para ownership ou autorização.
- Nenhuma organização ou perfil é criado no banco antes do preenchimento de `email_confirmed_at` **e** da comprovação válida no PostgreSQL dos aceites obrigatórios vigentes (`terms_of_use` e `privacy_policy` conferidos contra `private.legal_document_versions`), bloqueando provisionamento via chamadas diretas ao Supabase Auth sem aceite, com metadados adulterados ou por contorno via convite.
- Endpoint `POST /api/auth/magic-link` aplica validação `Same-Origin`, origem canônica confiável e rate limit compartilhado no PostgreSQL (`private.auth_rate_limits` + `public.consume_auth_rate_limit` restrita exclusivamente a `service_role`, revogada de `public`, `anon` e `authenticated`), usando digests `HMAC-SHA256`, extração de IP apenas sob proxy confiável explícito (`TRUSTED_PROXY_DEPTH` da direita para a esquerda, sem bucket global compartilhado quando ausente) e falha fechada (`503`).
- Convites de equipe armazenam apenas hash `SHA-256` (`token_hash` sem permissão `SELECT` para `authenticated`/`anon`), exigem correspondência exata com o e-mail confirmado, bloqueiam reutilização/revogação/expiração e impedem associação cruzada entre organizações ou elevação de privilégios (`profiles_immutable_identity`).
- Simples visualização das páginas jurídicas não gera aceite; `public.record_legal_acceptance` valida estritamente as versões vigentes em `private.legal_document_versions` (rejeitando versões inventadas, antigas ou adulteradas) e os registros históricos em `legal_acceptances` são imutáveis (`legal_acceptances_immutable`).
- `request_whatsapp_connection_purge` é executável somente por `service_role`, com o solicitante revalidado no banco (admin da mesma organização), conexão principal protegida em tabela privada sem grants e exclusão definitiva restrita ao ID de conexão.

## [0.1.0] - 2026-12-03

### Added
- Central de atendimento multi-tenant para WhatsApp construída em Next.js 15, TypeScript, Tailwind CSS e Supabase (PostgreSQL, Auth, Realtime e Storage privado `whatsapp-media`).
- Serviço conector dedicado `whatsapp-service` baseado em `@whiskeysockets/baileys` com sessões e diretórios de credenciais independentes por número conectado.
- Caixa de entrada escopada por ID de conexão WhatsApp, contrato técnico `PhoneScope` (`all`, `single`, `multiple`), preferência por usuário, quadro por estado de conversa, dock de abas e modo dividido.
- Envio administrativo autorizado de mensagens de texto e mídias compatíveis (imagens, áudios, vídeos e documentos), além de encaminhamento de mensagens dentro do mesmo tenant.
- Recursos operacionais por organização: etiquetas, respostas rápidas acionadas por `/`, notas internas de CRM, arquivamento/restauração persistente sem perda de mensagens e fundos de conversa claro/escuro.
- Migrations `0001` a `0038`, relatório SQL somente leitura de proveniência histórica e suíte automatizada de auditoria multi-tenant em PostgreSQL 17 (`supabase/rls-audit/`).

### Changed
- Sincronização em tempo real e polling deduplicados por identificadores reais de mensagem, reutilizando cache de identidade por conexão/sessão no serviço WhatsApp.
- Modo de demonstração isolado com dados fictícios locais quando variáveis públicas do Supabase não estão presentes, sem enfraquecer validações UUID das APIs reais.

### Fixed
- Navegação mobile no quadro de atendimento (retorno e acesso a configurações) e preservação do histórico visível da conversa quando o teclado virtual é aberto no celular (`a9a8a7b`, PR #106).

### Security
- Row-Level Security (`RLS`) ativa em todas as tabelas de tenant com helper privado `private.current_org_id()` e view `conversation_summaries` com `security_invoker = true`.
- Autorização server-side estrita em `send_outbound_message` e `authorize_message_forward`, bucket `whatsapp-media` privado (`public = false`), unicidade global de telefone conectado e cabeçalhos CSP/`X-Frame-Options` de produção.

[Unreleased]: https://github.com/deividjmoura/Customer-Conversations/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/deividjmoura/Customer-Conversations/releases/tag/v0.1.0
