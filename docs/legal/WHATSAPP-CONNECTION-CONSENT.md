# Termo de Consentimento e Declaração para Conexão de WhatsApp — Customer Conversations

> **Nota de transparência (minuta informativa e contratual):** texto público e especificação das confirmações obrigatórias exigidas do administrador da organização antes de gerar código de pareamento para conectar qualquer número de WhatsApp ao **Customer Conversations**. Sujeito a revisão jurídica antes de uso comercial definitivo.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Produto:** Customer Conversations  
**Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (CNPJ 69.987.201/0001-20)  
**Contato e privacidade:** servicosdegestaoqradmin@gmail.com

---

## 1. Como funciona tecnicamente a conexão de um número

Ao conectar um número de WhatsApp no **Customer Conversations**, o administrador vincula uma sessão multi-dispositivos dedicada à sua organização para centralizar o atendimento da equipe.

Para plena transparência antes da conexão, observe:

1. **Integração não oficial (`@whiskeysockets/baileys`):**  
   O Customer Conversations utiliza a biblioteca **`@whiskeysockets/baileys`** (integração técnica não oficial compatível com o protocolo WhatsApp Web multi-dispositivos). **Esta integração não é a API oficial da Meta Platforms (WhatsApp Business Cloud API)** e não conta com endosso, parceria ou garantia da Meta/WhatsApp.
2. **Escopo real de operações da conexão:**  
   Uma vez pareada pelo titular do aparelho por meio do código numérico temporário, a conexão permite à organização:
   - sincronizar e visualizar conversas individuais, grupos e listas de transmissão (ignorando publicações de `status@broadcast`);
   - sincronizar nomes, números e avatares básicos dos contatos atendidos;
   - armazenar mídias compatíveis (imagens, áudios, vídeos e documentos) em bucket privado isolado por organização;
   - enviar mensagens de texto e mídias e encaminhar mensagens em conversas diretas quando acionado por administrador autorizado no painel;
   - classificar conversas por etiquetas, notas internas de CRM e arquivamento.
3. **Riscos operacionais e ausência de garantia contra bloqueios:**  
   O WhatsApp pode desconectar sessões, exigir novo pareamento, alterar seu protocolo técnico a qualquer momento ou aplicar restrições, suspensões temporárias ou banimentos definitivos sobre números que utilizem conectores não oficiais ou violem suas políticas. **O Fornecedor não promete disponibilidade contínua da sessão nem ausência de bloqueios por parte do WhatsApp.**
4. **Proibição de spam e disparos não solicitados:**  
   É estritamente proibido utilizar a conexão para envio em massa não solicitado (*spam*), abordagem fria abusiva, automação predatória ou fraude.

---

## 2. Declarações obrigatórias do administrador antes do pareamento

Simplesmente visualizar esta página (`/consentimento-whatsapp`) ou digitar um telefone não conecta nenhuma conta nem registra aceite.

Na janela **Conectar WhatsApp** do painel administrativo, a geração do código de pareamento exige que um administrador autenticado marque **duas declarações independentes** (desmarcadas por padrão):

1. **Declaração de titularidade e autorização legítima:**  
   *“Declaro que sou titular ou representante expressamente autorizado deste número de WhatsApp e que a organização informou os colaboradores envolvidos sobre o acompanhamento comercial das conversas.”*
2. **Ciência técnica sobre a integração Baileys e regras de uso:**  
   *“Estou ciente de que a conexão utiliza integração não oficial (Baileys), sem garantia contra instabilidades ou bloqueios pelo WhatsApp, e comprometo-me a não realizar spam ou disparos abusivos, conforme o Termo de Conexão WhatsApp.”*

---

## 3. Evidência auditável registrada no servidor

Quando o administrador confirma as declarações acima e solicita o pareamento (`POST /api/whatsapp/pairing`), o servidor valida a autorização administrativa e grava em `public.legal_acceptances`:
- `user_id` do administrador autenticado;
- `organization_id` da organização titular;
- `whatsapp_connection_id` vinculado ao número;
- `document_type = 'whatsapp_connection_consent'` e `document_version` vigente (`0.2-draft`);
- metadados não sensíveis das confirmações (`account_authorized`, `baileys_acknowledged`, tipo de conta);
- `accepted_at` com data e hora exatas em UTC.

**Nunca** são gravados em `legal_acceptances` ou em logs da aplicação o código numérico de pareamento, tokens de sessão ou credenciais criptográficas do aparelho.

---

## 4. Desconexão, revogação e exclusão

O administrador ou o titular do aparelho pode interromper a vinculação a qualquer momento:
- **Pelo painel do Customer Conversations:** usando a ação **Desconectar** (pausa a sessão preservando o histórico), **Redefinir sessão** (invalida a credencial Baileys atual) ou **Excluir conexão** (remove a conexão conforme as regras de [Retenção, Desconexão e Exclusão](DATA-RETENTION-AND-DELETION.md));
- **Diretamente no celular (WhatsApp → Aparelhos conectados):** desconectando o dispositivo vinculado imediatamente, independentemente de acesso ao painel.

---

## 5. Deveres autônomos da Empresa Cliente perante terceiros

A declaração prestada pelo administrador ao conectar um número comprova a ciência das regras da Plataforma perante o Fornecedor, mas **não substitui** as obrigações próprias da Empresa Cliente (Controladora) perante a LGPD e a legislação trabalhista, incluindo a definição de base legal e a disponibilização de avisos de privacidade aos seus próprios clientes e colaboradores.
