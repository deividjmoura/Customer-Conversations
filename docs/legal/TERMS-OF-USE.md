# Termos de Uso — Customer Conversations

> **Nota de transparência (minuta informativa):** estes Termos regulam o acesso e a utilização do software **Customer Conversations** conforme sua arquitetura funcional atual. Trata-se de minuta contratual informativa que deve passar por revisão jurídica habilitada e definição das condições comerciais/operacionais marcadas como `[CONFIRMAR COM O TITULAR]` antes de contratação comercial definitiva.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Produto:** Customer Conversations  
**Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (Empresário individual — MEI, situação cadastral ATIVA)  
**Titular:** Deivid de Jesus de Moura  
**CNPJ:** 69.987.201/0001-20  
**Endereço comercial:** `[CONFIRMAR COM O TITULAR]`  
**Canal oficial de contato e suporte:** servicosdegestaoqradmin@gmail.com  
**Domínio oficial:** `[CONFIRMAR COM O TITULAR]`

---

## 1. Objeto e escopo da Plataforma

O **Customer Conversations** (“Plataforma”) é um software web multi-tenant voltado à centralização, organização e operação de atendimentos realizados via WhatsApp por organizações empresariais e equipes comerciais.

Entre as funcionalidades implementadas na Plataforma estão:
- criação de organização própria (*tenant*) e autenticação de usuários exclusivamente por e-mail via link mágico;
- gestão de membros da organização com papéis de administrador (`admin`) e membro (`member`) mediante convite autenticado;
- vinculação de múltiplos números de WhatsApp em sessões independentes por código numérico de pareamento;
- visualização de conversas em caixa de entrada escopada por conexão, quadro por estado de atendimento, dock de abas e modo dividido;
- envio de mensagens de texto e mídias suportadas (imagens, áudios, vídeos e documentos) e encaminhamento de mensagens dentro da mesma organização por administradores autorizados;
- organização interna por etiquetas, respostas rápidas (`/`), notas de relacionamento com o cliente (CRM) e arquivamento de conversas;
- modo de demonstração local com dados fictícios quando o ambiente não estiver conectado ao banco de produção.

> **Independência em relação ao WhatsApp/Meta:** o Customer Conversations **não** é um produto oficial do WhatsApp LLC nem da Meta Platforms, Inc., e não possui parceria, patrocínio, homologação ou afiliação com essas empresas.

---

## 2. Elegibilidade, cadastro e login somente por e-mail

1. **Capacidade e representação:** ao criar uma conta em `/cadastro`, o usuário declara ser maior de 18 anos, plenamente capaz e detentor de poderes para representar a organização em nome da qual utiliza a Plataforma.
2. **Autenticação sem senha:** o acesso ocorre exclusivamente pelo endereço de e-mail do usuário, por meio de link mágico temporário e de uso único enviado pelo Supabase Auth. Não são utilizados senhas, login social nem SMS.
3. **Provisionamento após confirmação:** nenhuma organização ativa é provisionada antes da confirmação efetiva do endereço de e-mail. O primeiro usuário confirmado de um novo cadastro recebe o papel de administrador/proprietário (`admin`) de sua organização exclusiva.
4. **Convites de equipe:** membros adicionais devem ingressar por convite emitido por um administrador da organização, utilizando exatamente o endereço de e-mail convidado. É vedado compartilhar o mesmo e-mail ou sessão entre múltiplas pessoas.
5. **Segurança da caixa de e-mail:** como o acesso depende da posse da caixa de entrada do usuário, o Cliente e seus usuários são integralmente responsáveis por proteger suas contas de e-mail corporativas/pessoais (inclusive com autenticação em dois fatores no provedor de e-mail) e por jamais encaminhar links mágicos a terceiros.
6. **Aceite expresso:** a simples leitura destes Termos em `/termos` não configura contratação automática. No momento do cadastro da conta, o aceite expresso dos Termos de Uso e a ciência da Política de Privacidade são registrados com identificação do usuário, versão do documento e data/hora UTC.

---

## 3. Regras específicas de conexão e uso do WhatsApp

1. **Tecnologia utilizada (transparência técnica):** a conexão de números de WhatsApp na Plataforma é realizada por meio do conector próprio baseado na biblioteca não oficial **`@whiskeysockets/baileys`** (protocolo multi-dispositivos do WhatsApp Web), e **não** pela API oficial da Meta (WhatsApp Business Cloud API).
2. **Autorização obrigatória sobre o número:** o Cliente declara e garante que é titular legítimo ou possui autorização expressa e comprovável do titular de cada linha telefônica e conta WhatsApp conectada à sua organização. É estritamente proibido tentar parear números de terceiros sem autorização.
3. **Declaração prévia ao pareamento:** antes de gerar o código de pareamento de qualquer número, o administrador deverá ler e confirmar o [Termo de Consentimento e Declaração para Conexão WhatsApp](WHATSAPP-CONNECTION-CONSENT.md), cujo aceite fica registrado em banco com versão, usuário e horário UTC.
4. **Ausência de garantia contra restrições do WhatsApp:** por tratar-se de integração não oficial sujeita às políticas e alterações técnicas unilaterais da Meta/WhatsApp, **o Fornecedor não garante disponibilidade ininterrupta da conexão nem ausência de desconexões, instabilidades, restrições temporárias ou bloqueios/banimentos de números pelo WhatsApp**. O Cliente compreende e assume os riscos operacionais decorrentes da escolha de utilizar essa modalidade de conexão.
5. **Proibição absoluta de spam e abuso:** é terminantemente proibido usar a Plataforma para disparos em massa não solicitados, correntes, abordagem abusiva, fraude ou qualquer prática que viole a legislação aplicável ou a [Política de Uso Aceitável](ACCEPTABLE-USE.md).

---

## 4. Responsabilidades da Empresa Cliente

Constituem obrigações exclusivas da Empresa Cliente (na qualidade de Controladora de sua operação de atendimento):
- definir e documentar a base legal aplicável ao tratamento dos dados pessoais de seus clientes finais, contatos e colaboradores;
- dar ciência prévia, clara e transparente aos seus vendedores, atendentes e colaboradores sobre o acompanhamento corporativo das conversas comerciais, observando a legislação trabalhista, acordos aplicáveis e o princípio da proporcionalidade;
- configurar e revisar periodicamente quem possui acesso administrativo (`admin`) ou operacional (`member`) em sua organização, revogando convites ou acessos quando um colaborador se desligar;
- responder pelo teor de todas as mensagens, arquivos, mídias, notas e etiquetas enviados ou registrados por seus usuários;
- abster-se de utilizar o painel para armazenar senhas bancárias, dados completos de cartões de pagamento ou dados pessoais sensíveis/de menores sem amparo legal específico.

---

## 5. Responsabilidades do Fornecedor

Compete ao Fornecedor (**69.987.201 DEIVID DE JESUS DE MOURA**):
- manter os controles arquiteturais de isolamento lógico entre organizações (*multi-tenant* com Row-Level Security no banco de dados e validações de autorização no servidor);
- proteger segredos de backend e credenciais técnicas de sessão fora do alcance do navegador;
- empregar esforços técnicos razoáveis para corrigir falhas de segurança comprovadas na Plataforma;
- tratar dados operacionais dos clientes apenas dentro das finalidades técnicas do serviço, nos termos da [Política de Privacidade](PRIVACY-POLICY.md) e do [Acordo de Tratamento de Dados (DPA)](DATA-PROCESSING-AGREEMENT.md).

---

## 6. Uso proibido, prevenção a abusos e suspensão

Além das regras detalhadas na [Política de Uso Aceitável](ACCEPTABLE-USE.md), é vedado ao Cliente e a qualquer usuário:
- tentar burlar políticas de Row-Level Security (`RLS`), manipular identificadores (`UUIDs`) de outras organizações ou explorar vulnerabilidades de API;
- automatizar requisições abusivas contra rotas de autenticação, pareamento ou envio de mensagens;
- utilizar a Plataforma para atividades ilícitas, difamatórias, discriminatórias, fraudulentas ou violadoras de direitos de terceiros;
- realizar engenharia reversa maliciosa, varredura não autorizada de infraestrutura ou ataques de negação de serviço.

O Fornecedor poderá limitar preventivamente taxas de requisição (*rate limit*) ou suspender temporariamente contas/conexões em caso de indício técnico fundamentado de comprometimento de segurança, fraude, abuso grave ou determinação legal, comunicando o administrador da organização sempre que seguro e juridicamente permitido.

---

## 7. Serviços de terceiros e disponibilidade

O funcionamento do Customer Conversations depende de serviços externos de infraestrutura (como **Supabase**, **Railway** e provedores de DNS/SMTP) e da própria rede do **WhatsApp**.

- Não há acordo de nível de serviço (*SLA*) implícito nestes Termos gerais. Eventuais metas de disponibilidade, janelas de manutenção e suporte dedicado dependerão de instrumento comercial específico (`[CONFIRMAR COM O TITULAR]`).
- Interrupções causadas por falhas de provedores de nuvem, operadoras de telecomunicações, alterações de protocolo do WhatsApp ou manutenção emergencial de segurança não configuram inadimplemento automático do Fornecedor, observados os limites inderrogáveis da legislação brasileira.

---

## 8. Propriedade intelectual

1. **Titularidade do Cliente:** cada organização cliente permanece titular de seus dados comerciais, cadastros e conteúdos licitamente tratados, concedendo ao Fornecedor apenas a autorização técnica necessária para hospedar, processar, transmitir e exibir tais conteúdos na execução da Plataforma.
2. **Titularidade do Fornecedor:** o código-fonte, arquitetura, banco de dados estrutural, identidade visual, textos institucionais e marca **Customer Conversations** pertencem ao Fornecedor ou aos respectivos licenciantes de componentes de código aberto (conforme suas próprias licenças). Estes Termos conferem direito de uso limitado, não exclusivo, intransferível e revogável durante a vigência da relação.

---

## 9. Condições comerciais, suporte e contratação específica

Valores de assinatura, planos, limites de números/usuários, prazos contratuais, forma de faturamento e escopo de suporte técnico não são fixados unilateralmente por esta minuta pública e devem ser formalizados em proposta ou contrato comercial próprio entre o Fornecedor e o Cliente (`[CONFIRMAR COM O TITULAR]`).

Dúvidas gerais, solicitações administrativas e pedidos de suporte podem ser encaminhados para **servicosdegestaoqradmin@gmail.com**.

---

## 10. Encerramento de conta e retenção

- O administrador da organização pode desconectar ou remover números WhatsApp pelo painel e solicitar o encerramento da conta pelo canal **servicosdegestaoqradmin@gmail.com**.
- O tratamento dos dados após desconexão ou encerramento observa a [Política de Retenção, Desconexão e Exclusão](DATA-RETENTION-AND-DELETION.md) e o [DPA](DATA-PROCESSING-AGREEMENT.md), ressalvada a guarda de registros exigidos por lei ou para exercício regular de direitos.

---

## 11. Limitação de responsabilidade

Na extensão permitida pela legislação brasileira aplicável, o Fornecedor não se responsabiliza por:
- conteúdo de mensagens enviadas, recebidas ou encaminhadas pelos usuários da organização cliente;
- bloqueios, suspensões ou banimentos aplicados pelo WhatsApp/Meta sobre linhas conectadas pelo Cliente;
- decisões comerciais, trabalhistas ou disciplinares tomadas pela Empresa Cliente com base no histórico de atendimento;
- prejuízos decorrentes de comprometimento da conta de e-mail do usuário ou de compartilhamento indevido de links mágicos/códigos de pareamento pelo próprio usuário.

Nenhuma disposição destes Termos afasta responsabilidades que não possam ser legalmente limitadas ou excluídas pelo ordenamento jurídico brasileiro.

---

## 12. Alterações dos Termos

Estes Termos poderão ser revisados periodicamente. A versão atualizada será disponibilizada em `/termos` com data de revisão visível. Mudanças substanciais serão informadas aos administradores cadastrados e, quando cabível, condicionarão a continuidade de uso à ciência/aceite da nova versão.

---

## 13. Legislação aplicável e foro

Estes Termos são regidos pelas leis da República Federativa do Brasil. O foro competente para dirimir controvérsias oriundas deste instrumento será definido conforme domicílio empresarial confirmado pelo titular (`[CONFIRMAR COM O TITULAR]`), respeitadas as normas legais imperativas de competência aplicáveis.

---

## 14. Identificação e contato oficial

- **Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (MEI — CNPJ 69.987.201/0001-20)  
- **Titular:** Deivid de Jesus de Moura  
- **E-mail oficial:** servicosdegestaoqradmin@gmail.com
