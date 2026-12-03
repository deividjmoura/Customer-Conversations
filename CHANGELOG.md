# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato baseia-se em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added
- Fluxo de cadastro (`/cadastro`) e login (`/login`) exclusivamente por e-mail via link mágico no Supabase Auth, com estados de envio, reenvio com contagem regressiva, link expirado e alternância clara entre criar conta e entrar.
- Migration `0039_email_auth_provisioning_and_consents.sql` com provisionamento transacional pós-confirmação de e-mail (`provision_authenticated_account`), rastreamento de proprietário inicial (`organizations.owner_user_id`), convites por organização (`organization_invitations`) e trilha auditável de aceites legais (`legal_acceptances`).
- Templates transacionais responsivos em HTML e texto puro (`supabase/templates/magic-link.{html,txt}` e `supabase/templates/confirm-signup.{html,txt}`) com identidade visual do produto, rodapé institucional do fornecedor e guia técnico de SMTP (`docs/auth-email-and-smtp.md`).
- Rotas públicas estáveis para documentos jurídicos e institucionais (`/privacidade`, `/termos`, `/uso-aceitavel`, `/seguranca`, `/dpa`, `/retencao-e-exclusao`, `/consentimento-whatsapp`, `/resposta-a-incidentes` e `/contato`) e rodapé acessível em `/login`, `/cadastro` e `/bem-vindo`.
- Guia de contribuição, manutenção de changelog e processo formal de release em `CONTRIBUTING.md`, além da suíte PostgreSQL 16 `supabase/rls-audit/auth-provisioning-audit.mjs`.

### Changed
- Revisão integral dos documentos de `docs/legal/` (`v0.2-draft`) com identificação empresarial oficial do fornecedor (`69.987.201 DEIVID DE JESUS DE MOURA`, CNPJ `69.987.201/0001-20`), distinção entre Fornecedor (Operador/Controlador independente da conta) e Empresa Cliente (Controladora do tenant), inventário real de cookies/armazenamento local e transparência sobre o conector não oficial Baileys.
- Modal administrativo de conexão WhatsApp e rota `POST /api/whatsapp/pairing` passam a exigir confirmação explícita de titularidade/autorização do número e ciência sobre a integração Baileys antes da geração do código de pareamento.
- Callback `GET /auth/callback` valida códigos de erro e expiração de link mágico, suporta troca PKCE e verificação `token_hash`, confirma o provisionamento no servidor e preserva redirecionamentos seguros da mesma origem.

### Removed
- Autenticação por senha (`signInWithPassword` e campo de senha na tela de login) substituída integralmente pelo acesso sem senha por e-mail.

### Security
- Nenhuma organização ou perfil é criado no banco antes do preenchimento de `email_confirmed_at` no Supabase Auth, eliminando criação de tenants órfãos por endereços não verificados.
- Endpoint `POST /api/auth/magic-link` aplica validação `Same-Origin`, limite de frequência por e-mail e por IP (`429 Retry-After`) e respostas uniformes que impedem enumeração pública de usuários cadastrados.
- Convites de equipe armazenam apenas hash `SHA-256` (`token_hash` sem permissão `SELECT` para `authenticated`/`anon`), exigem correspondência exata com o e-mail confirmado e impedem associação duplicada entre organizações.
- Simples visualização das páginas jurídicas não gera aceite; os registros em `legal_acceptances` são imutáveis para clientes e exigem manifestação explícita no cadastro ou no pareamento administrativo.

## [0.1.0] - 2026-12-03

### Added
- Central de atendimento multi-tenant para WhatsApp construída em Next.js 15, TypeScript, Tailwind CSS e Supabase (PostgreSQL, Auth, Realtime e Storage privado `whatsapp-media`).
- Serviço conector dedicado `whatsapp-service` baseado em `@whiskeysockets/baileys` com sessões e diretórios de credenciais independentes por número conectado.
- Caixa de entrada escopada por ID de conexão WhatsApp, contrato técnico `PhoneScope` (`all`, `single`, `multiple`), preferência por usuário, quadro por estado de conversa, dock de abas e modo dividido.
- Envio administrativo autorizado de mensagens de texto e mídias compatíveis (imagens, áudios, vídeos e documentos), além de encaminhamento de mensagens dentro do mesmo tenant.
- Recursos operacionais por organização: etiquetas, respostas rápidas acionadas por `/`, notas internas de CRM, arquivamento/restauração persistente sem perda de mensagens e fundos de conversa claro/escuro.
- Migrations `0001` a `0038`, relatório SQL somente leitura de proveniência histórica e suíte automatizada de auditoria multi-tenant em PostgreSQL 16 (`supabase/rls-audit/`).

### Changed
- Sincronização em tempo real e polling deduplicados por identificadores reais de mensagem, reutilizando cache de identidade por conexão/sessão no serviço WhatsApp.
- Modo de demonstração isolado com dados fictícios locais quando variáveis públicas do Supabase não estão presentes, sem enfraquecer validações UUID das rotas reais.

### Fixed
- Navegação mobile no quadro de atendimento (retorno e acesso a configurações) e preservação do histórico visível da conversa quando o teclado virtual é aberto no celular (`a9a8a7b`, PR #106).

### Security
- Row-Level Security (`RLS`) ativa em todas as tabelas de tenant com helper privado `private.current_org_id()` e view `conversation_summaries` com `security_invoker = true`.
- Autorização server-side estrita em `send_outbound_message` e `authorize_message_forward`, bucket `whatsapp-media` privado (`public = false`), unicidade global de telefone conectado e cabeçalhos CSP/`X-Frame-Options` de produção.

[Unreleased]: https://github.com/deividjmoura/Customer-Conversations/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/deividjmoura/Customer-Conversations/releases/tag/v0.1.0
