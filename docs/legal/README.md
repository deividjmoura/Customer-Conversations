# Documentação Jurídica e Institucional — Customer Conversations

> **Natureza destes documentos:** minutas informativas e contratuais alinhadas à arquitetura técnica atual do **Customer Conversations** (`v0.2-draft`, revisadas em `2026-12-03`). Estes textos orientam transparência, governança e contratação, mas **não constituem parecer jurídico nem garantia automática de conformidade**, devendo passar por revisão jurídica habilitada e confirmação dos campos operacionais marcados como `[CONFIRMAR COM O TITULAR]` antes de uso comercial definitivo.

---

## 1. Identificação oficial do fornecedor do software

- **Produto:** Customer Conversations
- **Nome empresarial:** 69.987.201 DEIVID DE JESUS DE MOURA
- **Titular:** Deivid de Jesus de Moura
- **CNPJ:** 69.987.201/0001-20
- **Enquadramento:** Empresário individual — Microempreendedor Individual (MEI)
- **Situação cadastral informada no documento:** ATIVA
- **E-mail profissional e canal de contato/privacidade:** servicosdegestaoqradmin@gmail.com
- **Endereço comercial para publicação pública:** `[CONFIRMAR COM O TITULAR]` *(dados residenciais e CPF do titular não são publicados)*
- **Domínio institucional oficial:** `[CONFIRMAR COM O TITULAR]`

> **Distinção essencial:** o fornecedor identificado acima provê o software **Customer Conversations**. Cada empresa ou organização cliente que cria uma conta na Plataforma atua de forma autônoma em seu próprio ambiente isolado (*tenant*) e não se confunde societária, trabalhista ou contratualmente com o fornecedor.

---

## 2. Índice dos documentos e rotas públicas

Todos os documentos abaixo residem exclusivamente nesta pasta `docs/legal/` e são servidos também em rotas públicas estáveis na interface web (sem expor arquivos Markdown brutos ao usuário final):

| Arquivo em `docs/legal/` | Rota pública na aplicação | Finalidade |
| --- | --- | --- |
| [PRIVACY-POLICY.md](PRIVACY-POLICY.md) | `/privacidade` | Política de Privacidade e tratamento de dados pessoais (LGPD). |
| [TERMS-OF-USE.md](TERMS-OF-USE.md) | `/termos` | Termos de Uso da Plataforma, regras de conta, responsabilidades e limites. |
| [ACCEPTABLE-USE.md](ACCEPTABLE-USE.md) | `/uso-aceitavel` | Política de Uso Aceitável, combate a spam, fraude e monitoramento abusivo. |
| [SECURITY-POLICY.md](SECURITY-POLICY.md) | `/seguranca` | Política de Segurança da Informação e controles técnicos efetivamente implementados. |
| [DATA-PROCESSING-AGREEMENT.md](DATA-PROCESSING-AGREEMENT.md) | `/dpa` | Acordo de Tratamento de Dados Pessoais (Cliente Controlador ↔ Fornecedor Operador). |
| [DATA-RETENTION-AND-DELETION.md](DATA-RETENTION-AND-DELETION.md) | `/retencao-e-exclusao` | Regras de retenção, desconexão de números WhatsApp, exportação e exclusão. |
| [WHATSAPP-CONNECTION-CONSENT.md](WHATSAPP-CONNECTION-CONSENT.md) | `/consentimento-whatsapp` | Declaração de autorização e ciência exigida antes do pareamento de números WhatsApp. |
| [INCIDENT-RESPONSE.md](INCIDENT-RESPONSE.md) | `/resposta-a-incidentes` | Plano operacional de resposta e comunicação de incidentes de segurança. |
| [LEGAL-REVIEW-CHECKLIST.md](LEGAL-REVIEW-CHECKLIST.md) | *(uso interno/governança)* | Checklist objetivo de pendências jurídicas, técnicas e operacionais antes de produção comercial. |

---

## 3. Resumo da arquitetura técnica auditada

Os textos desta pasta refletem fielmente o que está implementado no código-fonte:

1. **Autenticação exclusivamente por e-mail:** cadastro (`/cadastro`) e login (`/login`) via link mágico de uso único (*Magic Link*) pelo **Supabase Auth**, sem senha e sem login social. A criação da organização (*tenant*) ocorre somente após a confirmação do e-mail, atribuindo papel `admin` ao primeiro usuário.
2. **Isolamento multi-tenant:** Row-Level Security (`RLS`) no PostgreSQL/Supabase via `private.current_org_id()`, views com `security_invoker = true`, bloqueio de escrita direta pelo navegador em mensagens/conversas e validação de escopo no servidor.
3. **Integração WhatsApp não oficial (`@whiskeysockets/baileys`):** serviço Node.js dedicado hospedado em **Railway**, com sessões isoladas por número, pareamento por código numérico iniciado apenas por administrador autenticado mediante aceite registrado, sincronização de conversas e envio de mensagens de texto/mídia e encaminhamento escopado por tenant. **Não se trata de API oficial da Meta.**
4. **Registro de aceites (`public.legal_acceptances`):** simples visualização de páginas jurídicas não gera aceite; os aceites de Termos/Privacidade no cadastro e o termo de conexão WhatsApp no pareamento são gravados com usuário, organização, versão do documento e carimbo de data/hora UTC.
