# Checklist de Revisão Jurídica, Técnica e Liberação — Customer Conversations

Este checklist consolida o que **já foi implementado e verificado em código** nesta revisão (`v0.2-draft`, `2026-12-03`) e o que **permanece pendente de decisão/confirmação externa pelo titular ou assessoria jurídica** antes da operação comercial aberta ao público.

---

## A. Identificação empresarial e governança

- [x] Produto identificado oficialmente como **Customer Conversations**.
- [x] Fornecedor identificado exatamente como **69.987.201 DEIVID DE JESUS DE MOURA** (MEI, CNPJ **69.987.201/0001-20**, titular **Deivid de Jesus de Moura**, situação cadastral **ATIVA**).
- [x] Canal institucional de contato, suporte e privacidade unificado em **servicosdegestaoqradmin@gmail.com**.
- [x] CPF e endereço residencial do titular preservados fora de publicação pública.
- [x] Distinção expressa entre **Fornecedor do software** e cada **Empresa Cliente (Controladora de seu tenant)** em todos os documentos.
- [ ] **Endereço comercial/fiscal para publicação contratual e definição do foro competente:** `[CONFIRMAR COM O TITULAR]` *(impacto: identificação completa em contratos B2B/CDC e cláusula de eleição de foro nos Termos de Uso)*.
- [ ] **Domínio web institucional oficial:** `[CONFIRMAR COM O TITULAR]` *(impacto: URL canônica definitiva, configuração de Site URL no Supabase Auth e autenticação DNS do e-mail)*.
- [ ] **Encarregado de dados (DPO) ou formalização de dispensa de agente de pequeno porte (Resolução CD/ANPD nº 2/2022):** `[CONFIRMAR COM O TITULAR]` *(impacto: governança formal perante a ANPD, mantendo canal de atendimento ativo)*.

---

## B. Autenticação por e-mail e isolamento multi-tenant

- [x] Cadastro (`/cadastro`) e login (`/login`) implementados exclusivamente por e-mail via link mágico (*Magic Link*) no Supabase Auth, sem senha e sem login social.
- [x] Criação de `organizations` e `profiles` bloqueada antes de `email_confirmed_at` e sem comprovação válida dos aceites vigentes em `private.legal_document_versions` (tanto em trigger quanto em RPC e fluxos de convite).
- [x] Primeiro usuário confirmado recebe `role = 'admin'` e `organizations.owner_user_id`.
- [x] Provisionamento transacional idempotente sem duplicação de conta/organização e imune a `organization_id` enviado pelo navegador.
- [x] Convites escopados por organização com hash `SHA-256`, coluna `token_hash` oculta de clientes e validação simultânea do e-mail confirmado e dos aceites jurídicos vigentes.
- [x] Catálogo protegido de versões oficiais (`private.legal_document_versions`) e imutabilidade histórica (`legal_acceptances_immutable`), rejeitando versões inventadas, antigas ou adulteradas em `record_legal_acceptance`.
- [x] Mensagens neutras contra enumeração pública de contas, validação de *open redirect* e origem canônica (`safeRedirectPath` / `resolveTrustedAuthOrigin`), encerramento automático da sessão em falhas de provisionamento e *rate limit* compartilhado no PostgreSQL (`private.auth_rate_limits` + `consume_auth_rate_limit` restrita exclusivamente a `service_role`, com chaves `HMAC-SHA256` e sem bucket global compartilhado na ausência de IP confiável).
- [x] Testes automatizados em PostgreSQL 16 (`supabase/rls-audit/`, migrations `0001` a `0040`) cobrindo dois tenants, concorrência de *rate limit*, convites (expirados, revogados e reutilizados), aceites legais, bloqueio de elevação de privilégios e bloqueio cross-tenant.

---

## C. E-mail transacional e SMTP

- [x] Templates HTML responsivos e em texto puro criados em `supabase/templates/magic-link.{html,txt}` e `supabase/templates/confirm-signup.{html,txt}` com assunto `Seu acesso ao Customer Conversations`, remetente exibido `Customer Conversations`, rodapé empresarial completo e zero rastreamento.
- [x] Uso exclusivo da variável `{{ .ConfirmationURL }}`, sem mistura de variáveis de outros fluxos.
- [ ] **Configuração de provedor SMTP personalizado e autenticação DNS (`SPF`, `DKIM`, `DMARC`) em domínio próprio:** `[CONFIRMAR COM O TITULAR]` *(impacto crítico: sem SMTP customizado no Supabase Auth, o limite padrão de envio é muito baixo e inadequado para produção aberta)*.
- [ ] **Teste real de recebimento em caixa de e-mail externa após ativação do SMTP em produção:** pendente de execução no projeto Supabase conectado com SMTP homologado.

---

## D. Integração WhatsApp e transparência operacional

- [x] Documentação atualizada para refletir fielmente o conector **`@whiskeysockets/baileys`**, envio de texto/mídia, encaminhamento e CRM, removendo todas as premissas antigas de “somente leitura”.
- [x] Transparência explícita de que **não** se trata de API oficial da Meta e de que não há garantia contra instabilidades ou bloqueios pelo WhatsApp.
- [x] Dupla declaração desmarcada obrigatória antes do pareamento na interface e validação/registro server-side em `public.legal_acceptances`.
- [ ] **Avaliação jurídica e empresarial de apetite a risco quanto ao uso continuado de conector não oficial (Baileys) frente à API oficial da Meta:** `[CONFIRMAR COM O TITULAR]`.

---

## E. Infraestrutura, retenção e contratos comerciais

- [x] Inventário real de cookies, `localStorage` e `sessionStorage` documentado na Política de Privacidade.
- [x] Rotas públicas estáveis (`/privacidade`, `/termos`, `/uso-aceitavel`, `/seguranca`, `/dpa`, `/retencao-e-exclusao`, `/consentimento-whatsapp`, `/resposta-a-incidentes`, `/contato`) e rodapé acessível nas telas públicas.
- [ ] **Região exata dos serviços em produção (Supabase e Railway) e verificação documental dos termos/DPAs padrão desses provedores:** `[CONFIRMAR COM O TITULAR]` *(impacto: detalhamento de transferência internacional na Política de Privacidade e no DPA)*.
- [ ] **Prazos numéricos definitivos de retenção pós-encerramento e ciclo real de expiração de backups:** `[CONFIRMAR COM O TITULAR]` *(impacto: preenchimento final da matriz da Política de Retenção e do Anexo I do DPA)*.
- [ ] **Condições comerciais (preços, planos, SLA, suporte e prazo contratual):** `[CONFIRMAR COM O TITULAR]`.
- [ ] **Revisão final por advogado(a) habilitado(a) em Direito Digital / Proteção de Dados (LGPD):** pendente antes de tratar as minutas como instrumentos jurídicos definitivos.
