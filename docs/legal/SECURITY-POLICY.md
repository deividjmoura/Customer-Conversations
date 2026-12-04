# Política de Segurança da Informação — Customer Conversations

> **Nota de transparência (minuta técnica e institucional):** descreve os controles de segurança efetivamente implementados e auditados no repositório do **Customer Conversations**, sem alegar certificações externas inexistentes.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (CNPJ 69.987.201/0001-20)  
**Contato de segurança:** servicosdegestaoqradmin@gmail.com

---

## 1. Princípios de arquitetura segura

A arquitetura do Customer Conversations foi construída sob cinco diretrizes verificáveis em código e em suíte automatizada de testes:

1. **Isolamento estrito entre organizações (*multi-tenant*):** nenhuma consulta operacional confia apenas em filtros de interface; o PostgreSQL aplica Row-Level Security (`RLS`) com base no `auth.uid()` e no helper privado `private.current_org_id()`.
2. **Menor privilégio no banco de dados:** o papel público `anon` não possui permissão de leitura nem de escrita nas tabelas e views operacionais; clientes autenticados (`authenticated`) não possuem permissão de escrita direta em `messages`, `conversations` (exceto colunas estritas de workflow/arquivamento do próprio tenant), `customers`, `sellers`, `whatsapp_connections`, `organization_invitations` ou `legal_acceptances`.
3. **Validação obrigatória no servidor:** operações sensíveis (envio de link mágico, pareamento WhatsApp, envio de texto/mídia, encaminhamento, arquivamento e convites) validam sessão, origem (`Same-Origin`), papel do usuário e escopo do *tenant* no servidor e/ou em RPCs transacionais.
4. **Segredos restritos ao backend:** chaves privilegiadas (`SUPABASE_SERVICE_ROLE_KEY` e `WHATSAPP_SERVICE_TOKEN`) residem exclusivamente no ambiente privado do servidor/serviço conector, jamais em variáveis `NEXT_PUBLIC_*` ou bundles enviados ao navegador.
5. **Minimização de logs:** links mágicos de login, tokens de sessão, hashes de convite e códigos de pareamento do WhatsApp não são gravados nos logs da aplicação.

---

## 2. Autenticação e controle de acesso

- **Autenticação exclusivamente por e-mail (sem senha):** o cadastro (`/cadastro`) e o login (`/login`) utilizam links mágicos de uso único e expiração automática via Supabase Auth com fluxo PKCE (`/auth/callback`). A ausência de senhas elimina riscos de reutilização de credenciais vazadas (*credential stuffing*) no próprio produto.
- **Provisionamento somente após confirmação do e-mail e aceites jurídicos vigentes:** nenhuma organização (`organizations`) ou perfil ativo (`profiles`) é criado enquanto `email_confirmed_at` estiver nulo ou sem comprovação válida no banco dos aceites obrigatórios vigentes (`private.legal_document_versions`), inclusive em chamadas diretas ao Supabase Auth ou convites. Falhas no provisionamento pós-callback encerram imediatamente a sessão (`signOut`), impedindo sessões órfãs ou falso login bem-sucedido.
- **Imutabilidade de identidade, papel e trilha jurídica:** além de *grants* colunares mínimos, triggers no banco (`profiles_immutable_identity` e `legal_acceptances_immutable`) impedem mutação de `id`, `organization_id`, `role` ou adulteração do histórico de aceites legais, e `record_legal_acceptance` rejeita versões inventadas ou antigas.
- **Proteção compartilhada contra enumeração e abuso:** o endpoint de solicitação de acesso retorna respostas uniformes no login e aplica *rate limit* compartilhado e persistente no PostgreSQL (`private.auth_rate_limits` + `consume_auth_rate_limit` restrita exclusivamente a `service_role` no backend), armazenando apenas identificadores protegidos `HMAC-SHA256` (nunca e-mail ou IP em texto aberto), extraindo IP apenas sob proxy confiável explicitamente configurado (sem bucket global compartilhado que bloqueie terceiros quando não há IP verificável) e falhando fechado (`503`) em indisponibilidade.
- **Prevenção de *open redirect* e *Host poisoning*:** links mágicos e callbacks exigem origem canônica confiável (`NEXT_PUBLIC_SITE_URL` com `https://` em produção) e higienizam `next` por `safeRedirectPath`, aceitando somente caminhos internos relativos da mesma origem.
- **Convites protegidos:** convites de equipe geram token aleatório cujo valor bruto nunca é persistido no banco (armazena-se apenas o hash `SHA-256` em coluna sem permissão de leitura para clientes) e exigem correspondência exata com o e-mail confirmado no Supabase Auth.
- **Encerramento seguro de sessão:** o logout revoga a sessão no cliente e no servidor (`/api/auth/logout`), limpando os cookies autenticados.

---

## 3. Segurança da integração WhatsApp e de mídias

- **Sessões isoladas por conexão:** cada número de WhatsApp cadastrado possui identificador (`UUID`) próprio e diretório isolado de credenciais no volume persistente privado do serviço conector na Railway.
- **Proteção contra reassociação ou colisão de números:** restrições únicas e RPCs (`ensure_whatsapp_connection`, `register_whatsapp_connection`) impedem que um número já registrado seja sequestrado ou sobrescrito por outra conexão/organização.
- **Envio e encaminhamento autorizados:** a RPC `send_outbound_message` e a RPC `authorize_message_forward` exigem papel `admin` e verificam no banco que conversa, conexão ativa e destinatário pertencem exatamente ao mesmo *tenant*.
- **Armazenamento privado de mídia:** arquivos trafegam por bucket privado (`whatsapp-media`, `public = false`), com validação de tamanho e lista estrita de tipos MIME permitidos (`image/*`, `audio/*`, `video/*` e documentos selecionados) antes de anexação.

---

## 4. Segurança de aplicação, cabeçalhos e dependências

- **Cabeçalhos HTTP e CSP:** `next.config.mjs` configura Content Security Policy (CSP), `X-Frame-Options: DENY` em produção, `X-Content-Type-Options: nosniff`, `Referrer-Policy` e proteção de cache em rotas sensíveis (`Cache-Control: no-store`).
- **Verificação contínua em CI:** cada Pull Request executa auditoria de dependências (`npm audit --audit-level=low` na web e no `whatsapp-service`), lint, checagem estática de tipos TypeScript, testes unitários/rotas, build de produção e auditoria multi-tenant real em PostgreSQL 16 (`supabase/rls-audit/`).

---

## 5. Controles organizacionais e pendências operacionais

Esta Política descreve controles técnicos de software e **não** constitui certificação de conformidade. Antes da operação comercial em escala, permanecem sob verificação administrativa do titular (`[CONFIRMAR COM O TITULAR]`):
- configuração de SMTP transacional próprio com `SPF`, `DKIM` e `DMARC` em domínio autenticado;
- ativação de autenticação multifator (MFA) nas contas administrativas do titular nos painéis do GitHub, Supabase e Railway;
- confirmação da política e testes periódicos de restauração de backups junto aos provedores de infraestrutura.

---

## 6. Comunicação de vulnerabilidades e incidentes

Falhas de segurança identificadas de boa-fé ou suspeitas de incidente devem ser reportadas imediatamente para **servicosdegestaoqradmin@gmail.com**, seguindo-se o [Plano de Resposta a Incidentes](INCIDENT-RESPONSE.md).
