# Acordo de Tratamento de Dados Pessoais (DPA) — Customer Conversations

> **Nota de transparência (minuta contratual para revisão jurídica):** este instrumento disciplina as obrigações de proteção de dados pessoais quando **69.987.201 DEIVID DE JESUS DE MOURA** atua como **Operador** em nome da **Empresa Cliente (Controladora)** no uso do **Customer Conversations**. Trata-se de minuta contratual sujeita a revisão jurídica e ao preenchimento dos dados específicos do Cliente e dos campos marcados como `[CONFIRMAR COM O TITULAR]` antes de assinatura formal.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Controlador (Cliente):** `[IDENTIFICAR RAZÃO SOCIAL, CNPJ E ENDEREÇO DA EMPRESA CLIENTE NO CONTRATO]`  
**Operador (Fornecedor do software):** 69.987.201 DEIVID DE JESUS DE MOURA, Empresário individual — MEI (situação cadastral ATIVA), inscrito no CNPJ sob nº 69.987.201/0001-20, titular Deivid de Jesus de Moura, contato servicosdegestaoqradmin@gmail.com, endereço `[CONFIRMAR COM O TITULAR]`  
**Contrato principal vinculado:** `[CONFIRMAR COM O TITULAR / IDENTIFICAR PROPOSTA OU TERMOS APLICÁVEIS]`

---

## 1. Objeto e distinção de papéis

1.1. Este Acordo (“DPA”) rege o tratamento de dados pessoais realizado pelo **Operador** por conta e ordem da **Controladora** na execução das funcionalidades do software **Customer Conversations**, em conformidade com a Lei nº 13.709/2018 (LGPD) e a regulamentação da Autoridade Nacional de Proteção de Dados (ANPD).

1.2. **Escopo em que o Cliente é Controlador e o Fornecedor é Operador:** abrange os dados pessoais contidos nas conexões de WhatsApp vinculadas pela organização do Cliente, incluindo contatos, conversas, mensagens recebidas/enviadas/encaminhadas, arquivos de mídia sincronizados ou transmitidos, etiquetas, respostas rápidas, notas internas de CRM e registros operacionais de atendimento do respectivo *tenant*.

1.3. **Escopo excluído deste DPA (Controladoria independente do Fornecedor):** dados estritamente voltados ao cadastro e autenticação por e-mail de usuários na Plataforma, faturamento/obrigações fiscais próprias do Fornecedor, registros de aceite jurídico perante o Fornecedor e logs gerais de defesa da infraestrutura contra ataques permanecem sob controladoria independente do Fornecedor, regidos pela [Política de Privacidade](PRIVACY-POLICY.md).

---

## 2. Instruções documentadas e limites de finalidade

2.1. O Operador tratará os dados pessoais sob controle da Controladora **exclusivamente** para executar as operações técnicas acionadas pela Controladora e seus usuários autorizados na Plataforma:
- recepção, sincronização e organização de conversas e contatos das sessões WhatsApp conectadas pela Controladora;
- transmissão de mensagens de texto, mídias e encaminhamentos expressamente comandados por usuários autorizados da Controladora;
- armazenamento isolado por `organization_id` no banco de dados e em bucket privado de mídia (`whatsapp-media`);
- exibição paginada, busca, classificação por etiquetas, notas internas, arquivamento e exclusão de conexões/dados conforme comandos do administrador da Controladora;
- suporte técnico mediante solicitação autorizada da Controladora.

2.2. É expressamente vedado ao Operador:
- vender, alugar ou ceder conversas, contatos ou mídias da Controladora a terceiros;
- utilizar dados operacionais da Controladora para marketing próprio, enriquecimento de bases externas ou treinamento de modelos de inteligência artificial;
- acessar conteúdo de conversas sem necessidade técnica justificada por suporte solicitado ou apuração de incidente de segurança.

2.3. Caso o Operador identifique que uma instrução da Controladora viola manifestamente a LGPD ou outra norma aplicável, informará a Controladora para adequação, podendo suspender a execução específica da instrução ilícita.

---

## 3. Obrigações da Controladora (Empresa Cliente)

Compete à Controladora:
1. definir e documentar as finalidades legítimas e as bases legais (arts. 7º e, quando cabível, 11 da LGPD) para o tratamento dos dados de seus clientes finais, contatos, representantes e vendedores/colaboradores;
2. cumprir o dever de transparência perante os titulares (incluindo avisos de privacidade a clientes e ciência prévia aos colaboradores que operam números conectados);
3. garantir que possui titularidade ou autorização jurídica válida sobre cada linha telefônica conectada ao WhatsApp;
4. gerenciar com diligência os usuários (`admin` e `member`) e convites de sua organização, revogando acessos imediatamente após desligamentos;
5. avaliar e assumir os riscos regulatórios, trabalhistas e operacionais decorrentes da conexão via biblioteca não oficial (`@whiskeysockets/baileys`).

---

## 4. Obrigações e medidas de segurança do Operador

O Operador compromete-se a:
1. manter isolamento lógico por organização (*tenant*) mediante políticas de Row-Level Security (`RLS`) no banco PostgreSQL/Supabase e verificações de autorização no servidor;
2. assegurar que pessoas autorizadas a operar ou manter a infraestrutura estejam sujeitas a dever de confidencialidade;
3. manter chaves privilegiadas (`service_role` e tokens internos do conector WhatsApp) restritas ao ambiente de servidor, fora do código cliente e dos logs;
4. armazenar mídias em bucket privado (`public = false`) com validação de escopo por organização antes de qualquer leitura/download;
5. não registrar tokens de autenticação, links mágicos ou códigos de pareamento em logs operacionais;
6. cooperar tecnicamente com a Controladora nos termos das cláusulas seguintes.

Os controles técnicos efetivamente implementados estão descritos na [Política de Segurança](SECURITY-POLICY.md). Este DPA não declara possuir certificações externas (como ISO 27001 ou SOC 2) pelo Operador.

---

## 5. Suboperadores e infraestrutura tecnológica

5.1. Para viabilizar tecnicamente a Plataforma, a arquitetura do Customer Conversations utiliza os seguintes provedores de infraestrutura tecnológica:

| Provedor | Função técnica verificada no projeto | Dados envolvidos | Região / país e contrato formal do provedor |
| --- | --- | --- | --- |
| **Supabase** | Autenticação, banco PostgreSQL com RLS, Realtime e Storage privado (`whatsapp-media`) | Metadados da organização, contatos, conversas, mensagens, notas e mídias | `[CONFIRMAR COM O TITULAR]` *(verificar região do projeto de produção e termos/DPA vigentes da conta Supabase)* |
| **Railway** | Execução da aplicação web (`Next.js`), do serviço `whatsapp-service` (Baileys) e volume persistente privado de sessão | Tráfego em processamento, logs técnicos mínimos e credenciais criptográficas de sessão WhatsApp | `[CONFIRMAR COM O TITULAR]` *(verificar região do serviço e termos/DPA vigentes da conta Railway)* |
| **Provedor SMTP (quando habilitado)** | Envio de e-mails transacionais de link mágico pelo Supabase Auth | Endereço de e-mail dos usuários da Plataforma | `[CONFIRMAR COM O TITULAR]` *(pendente de configuração e homologação)* |

> **Nota de veracidade:** não se declara neste documento que contratos personalizados ou aditivos específicos de proteção de dados já foram assinados individualmente com os provedores de nuvem acima sem a prévia verificação documental pelo titular (`[CONFIRMAR COM O TITULAR]`).

5.2. Caso o Operador substitua ou adicione novo suboperador relevante que trate dados operacionais da Controladora, comunicará os administradores cadastrados com antecedência razoável (`[CONFIRMAR COM O TITULAR — definir prazo contratual de notificação prévia]`), permitindo avaliação pela Controladora.

---

## 6. Transferência internacional de dados

Quando a infraestrutura dos suboperadores listados na Cláusula 5 envolver processamento ou armazenamento fora do território brasileiro, as partes deverão verificar a região efetivamente contratada e observar os mecanismos de transferência internacional admitidos pelo art. 33 da LGPD e pelas normas da ANPD (`[CONFIRMAR COM O TITULAR]`).

---

## 7. Auxílio no atendimento a direitos dos titulares

7.1. Como a Controladora detém a relação direta com seus clientes finais e colaboradores, compete-lhe decidir sobre o mérito das solicitações baseadas no art. 18 da LGPD.

7.2. Se um titular contatar diretamente o Operador pelo canal **servicosdegestaoqradmin@gmail.com** acerca de conversas ou contatos pertencentes à organização da Controladora, o Operador encaminhará a solicitação à Controladora sem demora injustificada, abstendo-se de alterar ou divulgar dados operacionais sem instrução da Controladora, salvo obrigação legal cogente.

7.3. O Operador prestará auxílio técnico razoável, dentro das capacidades da Plataforma, para localização, correção ou eliminação de registros determinados pela Controladora.

---

## 8. Incidentes de segurança

8.1. Caso o Operador tome conhecimento de incidente de segurança confirmado em sua infraestrutura que acarrete acesso não autorizado, vazamento, perda ou alteração indevida de dados pessoais tratados em nome da Controladora, notificará a Controladora **sem demora injustificada**, conforme o [Plano de Resposta a Incidentes](INCIDENT-RESPONSE.md).

8.2. A notificação conterá as informações técnicas disponíveis no momento (data/hora da detecção, natureza do evento, categorias de dados potencialmente afetados, medidas imediatas de contenção e canal de acompanhamento), cabendo à Controladora avaliar e efetuar as comunicações legais à ANPD e aos titulares quando exigidas pelo art. 48 da LGPD.

---

## 9. Retenção, desconexão e encerramento do tratamento

9.1. Durante a vigência do uso, o administrador da Controladora pode desconectar números (interrompendo novas sincronizações) ou acionar a exclusão segura de conexões conforme disponibilizado no painel.

9.2. Encerrada a relação contratual ou mediante instrução expressa e autenticada da Controladora, os dados operacionais da organização serão eliminados do ambiente ativo observando os procedimentos e janelas a serem definidos contratualmente (`[CONFIRMAR COM O TITULAR]`) e detalhados na [Política de Retenção, Desconexão e Exclusão](DATA-RETENTION-AND-DELETION.md), ressalvadas obrigações legais de guarda e o ciclo técnico de expiração de backups.

---

## 10. Demonstração de conformidade e disposições finais

10.1. Mediante solicitação razoável da Controladora, o Operador disponibilizará informações técnicas sobre os controles de isolamento e segurança implementados, preservando segredos industriais, credenciais e a confidencialidade de outras organizações clientes.

10.2. Cada parte responde pelos danos que causar em razão de violação das obrigações que lhe são atribuídas pela LGPD e por este DPA, nos termos dos arts. 42 a 45 da LGPD.

---

## Anexo I — Quadro resumo do tratamento sob encomenda

| Item | Descrição |
| --- | --- |
| **Controladora** | Organização cliente titular da conta no Customer Conversations (`[PREENCHER NA CONTRATAÇÃO]`) |
| **Operador** | 69.987.201 DEIVID DE JESUS DE MOURA — CNPJ 69.987.201/0001-20 |
| **Categorias de titulares** | Clientes finais/consumidores da Controladora, leads/contatos comerciais, vendedores/atendentes e participantes de conversas conectadas |
| **Categorias de dados** | Nome, telefone, foto/perfil público do contato, identificadores de chat (`JID`), mensagens de texto, mídias (`image`, `audio`, `video`, `document`), horários, status, etiquetas e notas de CRM |
| **Natureza das operações** | Sincronização, armazenamento isolado por tenant, indexação/consulta, transmissão e encaminhamento comandados pelo painel e exclusão mediante comando |
| **Prazo de retenção e janela pós-rescisão** | `[CONFIRMAR COM O TITULAR]` *(definir em conjunto com o contrato principal)* |
