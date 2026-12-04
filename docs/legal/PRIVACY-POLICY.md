# Política de Privacidade — Customer Conversations

> **Nota de transparência (minuta informativa):** este documento descreve o tratamento de dados pessoais realizado no âmbito do software **Customer Conversations** com base na arquitetura técnica auditada do projeto. Trata-se de minuta institucional sujeita a revisão jurídica por profissional habilitado antes de ser considerada parecer jurídico ou garantia formal de conformidade. Campos operacionais ou contratuais que dependem de definição administrativa externa estão sinalizados como `[CONFIRMAR COM O TITULAR]`.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Produto:** Customer Conversations  
**Fornecedor do software:** 69.987.201 DEIVID DE JESUS DE MOURA (Empresário individual — Microempreendedor Individual — MEI, situação cadastral ATIVA)  
**Titular:** Deivid de Jesus de Moura  
**CNPJ:** 69.987.201/0001-20  
**Endereço comercial para correspondência jurídica:** `[CONFIRMAR COM O TITULAR]`  
**Canal de contato, suporte e privacidade (LGPD):** servicosdegestaoqradmin@gmail.com  
**Encarregado pelo tratamento de dados (DPO) / regime de agente de pequeno porte:** `[CONFIRMAR COM O TITULAR]` *(avaliar e formalizar indicação ou dispensa legal aplicável a MEI/agente de pequeno porte nos termos da Resolução CD/ANPD nº 2/2022, mantendo canal de atendimento ativo no e-mail acima)*

---

## 1. Objetivo e escopo

Esta Política de Privacidade explica como dados pessoais são coletados, utilizados, armazenados, compartilhados e protegidos no uso do **Customer Conversations** (“Plataforma”), central web multi-tenant de organização e atendimento de conversas via WhatsApp.

Esta Política abrange:
- visitantes das páginas públicas da Plataforma;
- administradores e membros de organizações clientes que criam conta ou acessam o painel;
- titulares de números de WhatsApp conectados por uma organização cliente;
- contatos, clientes finais, vendedores e participantes cujas conversas, mensagens, mídias e notas sejam sincronizadas ou registradas por uma organização cliente.

---

## 2. Papéis na LGPD: Fornecedor do software x Empresa Cliente

O fornecedor do software **não deve ser confundido** com cada empresa ou organização cliente que utiliza o sistema. A Lei Geral de Proteção de Dados Pessoais (Lei nº 13.709/2018 — LGPD) diferencia quem toma as decisões sobre o tratamento (**Controlador**) de quem executa o tratamento em nome do controlador (**Operador**):

1. **Empresa Cliente como Controladora (dados operacionais do atendimento):**  
   Cada organização cliente que utiliza o Customer Conversations decide quais números de WhatsApp conectar, quais colaboradores convidar, com quais contatos conversar, quais etiquetas e notas registrar e por quanto tempo manter seu acervo comercial. Em relação aos dados pessoais de seus clientes finais, contatos, vendedores e conversas, **a organização cliente atua como Controladora**.
2. **Fornecedor como Operador (dados operacionais do tenant):**  
   Ao hospedar, sincronizar, organizar, transmitir mensagens autorizadas, armazenar mídias em bucket privado e isolar os dados por organização, **69.987.201 DEIVID DE JESUS DE MOURA** atua como **Operador**, tratando esses dados exclusivamente conforme as funcionalidades acionadas pelo Cliente e o [Acordo de Tratamento de Dados (DPA)](DATA-PROCESSING-AGREEMENT.md).
3. **Fornecedor como Controlador independente (gestão da conta e segurança da Plataforma):**  
   O Fornecedor atua como **Controlador independente** estritamente quanto aos dados necessários para criar e autenticar contas de usuários na Plataforma, gerir vínculos de organizações e convites, registrar aceites jurídicos, prevenir abuso/fraude, manter logs técnicos de segurança e cumprir obrigações legais próprias.

---

## 3. Categorias de dados pessoais tratados

Conforme os recursos efetivamente utilizados, são tratados os seguintes grupos de dados:

### 3.1 Dados de cadastro, autenticação por e-mail e organização
- Endereço de e-mail do usuário (única credencial de autenticação, via link mágico de uso único — sem coleta nem armazenamento de senhas);
- Identificador único do usuário (`UUID` no Supabase Auth) e data/hora de confirmação do e-mail (`email_confirmed_at`);
- Nome de exibição do usuário e nome da organização (quando informados opcionalmente como dados de configuração);
- Identificador da organização (`organization_id`), papel de acesso (`admin` ou `member`), registro do usuário proprietário inicial (`owner_user_id`) e convites emitidos/aceitos (`organization_invitations`, com token armazenado apenas em hash `SHA-256`).

### 3.2 Dados de conexões WhatsApp
- Número de telefone em formato internacional (`E.164`), tipo de conta declarada (`business` ou `personal`), status técnico da conexão (`pending`, `connected`, `disconnected`, `error`) e vínculo com o registro interno da organização;
- Credenciais técnicas da sessão multi-dispositivo geradas pela biblioteca `@whiskeysockets/baileys`, mantidas exclusivamente em volume persistente privado no backend do serviço conector, sem exposição ao navegador.

### 3.3 Contatos, conversas, mensagens, mídias e CRM
- Dados de contatos e perfis sincronizados: nome exibido, número de telefone, identificador de chat (`JID` individual, de grupo ou lista de transmissão — comunicações `status@broadcast` são descartadas) e URL/metadado de foto de perfil quando disponível;
- Conteúdo e metadados de mensagens recebidas, sincronizadas do histórico ou enviadas/encaminhadas pelo painel: texto, tipo de mensagem (`text`, `image`, `audio`, `video`, `document`), direção (`inbound` / `outbound`), remetente, horários de envio, status e origem de ingestão;
- Arquivos de mídia (imagens, áudios, vídeos e documentos permitidos) armazenados em bucket privado (`whatsapp-media`) com controle de acesso por organização;
- Dados operacionais internos criados pela equipe da organização cliente: etiquetas (`conversation_tags`), respostas rápidas (`quick_replies`), status de atendimento/arquivamento e notas internas sobre o contato (`customer_notes`).

### 3.4 Registros de consentimento, auditoria e segurança
- Trilha de aceites legais (`legal_acceptances`): usuário autenticado, organização, tipo e versão do documento aceito (Termos de Uso, Política de Privacidade e Consentimento para Conexão WhatsApp), vínculo da conexão quando aplicável e data/hora UTC;
- Auditoria administrativa (`admin_conversation_access`) de acessos e ações relevantes no painel;
- Metadados técnicos mínimos de requisição (como endereço IP para limitação de taxa contra abuso no envio de links mágicos, cabeçalhos de origem e registros de erro operacional sem conteúdo de tokens ou links mágicos).

> **Dados sensíveis e de crianças/adolescentes:** a Plataforma não solicita dados pessoais sensíveis (art. 5º, II, LGPD) nem foi projetada para tratar dados de crianças ou adolescentes. Contudo, conversas livres de WhatsApp podem conter informações enviadas espontaneamente por terceiros; cabe à organização cliente (Controladora) orientar sua equipe, evitar coleta desnecessária e aplicar salvaguardas legais específicas quando aplicável.

---

## 4. Finalidades e bases legais

### 4.1 Quando o Fornecedor atua como Controlador independente

| Finalidade | Dados principais | Base legal na LGPD |
| --- | --- | --- |
| Criar conta, autenticar acesso por link mágico no e-mail e provisionar organização pós-confirmação | E-mail, `UUID`, nome opcional, dados da organização | Execução de contrato ou procedimentos preliminares (art. 7º, V) |
| Gerenciar permissões (`admin`/`member`) e convites entre membros da organização | E-mail convidado, hash de token, papel, `organization_id` | Execução de contrato (art. 7º, V) |
| Registrar evidência de aceite dos Termos, ciência de Privacidade e autorização de conexão WhatsApp | `user_id`, `organization_id`, versão do documento, data/hora UTC | Cumprimento de obrigação legal/regulatória e exercício regular de direitos (art. 7º, II e VI) |
| Prevenir enumeração de contas, abuso de reenvio (*rate limit*), acessos cruzados e incidentes de segurança | IP de origem em memória/logs técnicos, eventos de auditoria | Legítimo interesse na segurança do serviço e prevenção à fraude (art. 7º, IX) e art. 46 da LGPD |
| Atender solicitações de titulares e cumprir obrigações fiscais/legais aplicáveis ao Fornecedor | Identificação do solicitante e registros pertinentes | Cumprimento de obrigação legal/regulatória (art. 7º, II) |

### 4.2 Quando a Empresa Cliente atua como Controladora (e o Fornecedor como Operador)

O tratamento de conversas, mensagens, contatos, mídias e notas no painel ocorre exclusivamente para executar as funcionalidades contratadas/acionadas pela organização cliente (centralização de atendimento, resposta, encaminhamento autorizado, organização por etiquetas e histórico). **Cabe à Empresa Cliente definir, documentar e informar aos titulares a base legal aplicável** às suas operações comerciais e trabalhistas (como execução de contrato com seu consumidor, atendimento pré-contratual, legítimo interesse avaliado ou obrigação legal).

O Fornecedor **não** utiliza conversas, contatos ou mídias dos clientes para publicidade, comercialização de bases, perfilamento comportamental próprio ou treinamento de modelos de inteligência artificial.

---

## 5. Integração com WhatsApp e origem dos dados

A conexão de números ao Customer Conversations utiliza a biblioteca de código aberto **`@whiskeysockets/baileys`** (integração não oficial baseada no protocolo WhatsApp Web multi-dispositivos), e **não** a API oficial da Meta Platforms (WhatsApp Business Cloud API).

- Nenhum número é conectado apenas pela digitação do telefone: a vinculação exige ação expressa de um administrador da organização, confirmação específica de responsabilidade e inserção manual do código temporário de pareamento no próprio aparelho celular titular da conta.
- A autorização do usuário que realiza o pareamento não substitui o dever da Empresa Cliente de informar seus colaboradores/vendedores e seus clientes finais sobre o tratamento das conversas.

---

## 6. Compartilhamento de dados e operadores de infraestrutura

Os dados pessoais não são vendidos nem compartilhados para fins publicitários. O acesso ocorre apenas:

1. **Dentro da própria organização cliente:** entre usuários autenticados pertencentes ao mesmo `organization_id`, respeitando os papéis `admin` e `member` e o isolamento por Row-Level Security (`RLS`).
2. **Provedores de infraestrutura tecnológica identificados na arquitetura do projeto:**
   - **Supabase:** autenticação por e-mail (Supabase Auth), banco de dados PostgreSQL com RLS, atualizações em tempo real (Realtime) e armazenamento privado de mídias (`whatsapp-media`). Região exata do projeto em produção e formalização de DPA próprio do provedor: `[CONFIRMAR COM O TITULAR]`.
   - **Railway:** hospedagem e execução da aplicação web (`Next.js`) e do serviço conector WhatsApp (`whatsapp-service`), incluindo volume persistente privado para credenciais técnicas de sessão. Região exata de execução e formalização contratual específica: `[CONFIRMAR COM O TITULAR]`.
   - **Provedor de SMTP transacional (quando configurado para produção):** envio dos e-mails de autenticação em apoio ao Supabase Auth. Provedor e domínio remetente autenticado: `[CONFIRMAR COM O TITULAR]`.
3. **Interação com a rede do WhatsApp:** quando um administrador ou membro autorizado opera uma conexão ativa, mensagens e mídias enviadas transitam pelos servidores do WhatsApp/Meta conforme a conta conectada pelo próprio Cliente.
4. **Autoridades públicas:** mediante obrigação legal, regulatória ou ordem judicial/administrativa válida.

---

## 7. Transferência internacional de dados

Os provedores de nuvem utilizados na arquitetura (**Supabase** e **Railway**) podem processar ou armazenar dados em data centers localizados fora do Brasil, a depender da região configurada na conta de produção (`[CONFIRMAR COM O TITULAR]`). Quando houver transferência internacional de dados pessoais, o tratamento observará os mecanismos previstos no art. 33 da LGPD e na regulamentação da Autoridade Nacional de Proteção de Dados (ANPD), devendo a região efetiva e os instrumentos contratuais dos provedores ser verificados antes da operação comercial em escala.

---

## 8. Cookies, sessões e armazenamento local no navegador

Com base no inventário técnico do código-fonte, a Plataforma utiliza **exclusivamente** cookies e chaves locais estritamente funcionais e de preferência de interface — **sem cookies de publicidade, pixels de rastreamento, SDKs de analytics de terceiros ou gravação de tela**:

| Mecanismo | Nome / padrão | Finalidade técnica | Escopo / duração |
| --- | --- | --- | --- |
| Cookie HTTP / SSR | `sb-*-auth-token*` | Manter e renovar a sessão autenticada do Supabase Auth e o verificador PKCE do link mágico | Sessão autenticada (`SameSite=Lax`, `Secure` em HTTPS) |
| Cookie funcional | `cc-inbox-<prefixo>` | Lembrar a conexão WhatsApp selecionada pelo usuário no painel (sempre revalidada por RLS no servidor) | Até 1 ano (`SameSite=Lax`, `Secure` em HTTPS) |
| `localStorage` | `cc-theme` | Salvar preferência visual de tema claro ou escuro | Persistente no navegador local |
| `localStorage` | `cc-inbox-<prefixo>:<conexao>` e `:wallpaper` | Preferências locais de conversas fixadas/silenciadas na interface e papel de parede do chat | Persistente no navegador local, isolado por usuário/conexão |
| `localStorage` | `cc-notifications-v1` | Preferências de alerta sonoro e notificações de área de trabalho | Persistente no navegador local |
| `sessionStorage` | Chaves efêmeras de envio/aba | Evitar duplicidade de requisição ao reenviar mensagem na mesma aba e controlar eventos da aba ativa | Encerrado ao fechar a aba do navegador |

As fontes tipográficas (`Inter Variable` e `Bricolage Grotesque Variable`) são empacotadas localmente na aplicação, sem requisições externas a servidores de fontes de terceiros.

---

## 9. Segurança da informação

O Customer Conversations adota controles técnicos alinhados ao princípio de segurança desde a concepção, detalhados na [Política de Segurança](SECURITY-POLICY.md):
- autenticação sem senha por link mágico de uso único e expiração automática;
- isolamento multi-tenant no banco via Row-Level Security (`RLS`) e helper privado `private.current_org_id()`;
- chave administrativa (`service_role`) restrita ao backend privado, jamais exposta ao navegador;
- bloqueio de escrita direta de mensagens pelo navegador e validação server-side de escopo/tenant;
- bucket `whatsapp-media` privado (`public = false`) com lista restrita de tipos MIME;
- ausência de registro de links mágicos, códigos de pareamento ou tokens em logs da aplicação.

Nenhum sistema conectado à internet é imune a falhas; eventuais incidentes relevantes seguem o [Plano de Resposta a Incidentes](INCIDENT-RESPONSE.md).

---

## 10. Retenção e eliminação de dados

Os dados pessoais são mantidos apenas pelo período necessário ao cumprimento das finalidades descritas, das instruções da organização Controladora e de obrigações legais ou exercício regular de direitos, conforme a [Política de Retenção, Desconexão e Exclusão](DATA-RETENTION-AND-DELETION.md).

- **Desconectar um número WhatsApp** interrompe a sessão e novas sincronizações, mas **preserva** o histórico já armazenado até que o administrador solicite a exclusão da conexão/dados.
- Prazos numéricos definitivos de expurgo automático pós-encerramento contratual e de ciclos de backup dependem de definição operacional formal: `[CONFIRMAR COM O TITULAR]`.

---

## 11. Direitos dos titulares e como exercê-los (LGPD)

Nos termos do art. 18 da LGPD, o titular de dados pessoais tem direito a solicitar, quando aplicável:
- confirmação da existência de tratamento e acesso aos dados;
- correção de dados incompletos, inexatos ou desatualizados;
- anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade com a LGPD;
- portabilidade dos dados, observada a regulamentação da ANPD e os segredos comercial e industrial;
- informação sobre entidades públicas e privadas com as quais houve uso compartilhado;
- informação sobre a possibilidade de não fornecer consentimento e sobre as consequências da negativa, bem como revogação do consentimento quando esta for a base legal aplicável.

### Procedimento de solicitação
1. Envie sua solicitação para **servicosdegestaoqradmin@gmail.com**, informando nome, forma de contato (e-mail ou número de telefone relacionado) e o pedido específico.
2. Para proteger titulares contra divulgação indevida, poderá ser solicitada comprovação proporcional de identidade.
3. **Solicitações referentes a conversas de uma Empresa Cliente:** quando o pedido disser respeito a mensagens, contatos ou atendimentos controlados por uma organização cliente específica, o Fornecedor (na qualidade de Operador) registrará o recebimento, orientará ou encaminhará a demanda ao respectivo Controlador responsável e prestará o auxílio técnico cabível nos termos do DPA.
4. **Solicitações referentes a cadastro/autenticação na Plataforma:** quando o Fornecedor for o Controlador independente, responderá diretamente nos prazos previstos na LGPD.

---

## 12. Alterações desta Política

Esta Política poderá ser atualizada para refletir melhorias de segurança, mudanças funcionais, ajustes de infraestrutura ou exigências legais/regulatórias. A versão vigente e a data de atualização permanecem públicas em `/privacidade`. Quando houver alteração relevante que exija nova ciência ou aceite de usuários cadastrados, a versão será incrementada e apresentada de forma destacada.

---

## 13. Identificação e contato

- **Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (MEI — CNPJ 69.987.201/0001-20)  
- **Titular:** Deivid de Jesus de Moura  
- **E-mail institucional e canal de privacidade:** servicosdegestaoqradmin@gmail.com  
- **Página pública de contato e direitos LGPD:** `/contato`
