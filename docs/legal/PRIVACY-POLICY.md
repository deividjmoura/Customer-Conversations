# Política de Privacidade — Customer-Conversations

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial:** a afirmação de que “a integração real com WhatsApp não está habilitada” (Seção 1) está desatualizada, assim como o escopo de “visualização” de conversas (Seção 1) e o papel do operador restrito a “hospedar e exibir” (Seção 2) — o código já implementa conexão multi-conta, envio de mensagens e mídias (a operação em produção não é afirmada por este aviso).

**Status:** minuta para revisão jurídica e operacional  
**Versão:** 0.1-draft  
**Última atualização:** 2026-12-01  
**Controlador deste site/conta:** [RAZÃO SOCIAL], CNPJ [PREENCHER]  
**Canal de privacidade:** [E-MAIL]  
**Encarregado, quando aplicável:** [NOME/CONTATO OU EXPLICAÇÃO DA DISPENSA]

## 1. Objetivo e abrangência

Esta Política explica como o Customer-Conversations trata dados pessoais no cadastro, autenticação, administração da conta e, quando habilitado, visualização de conversas comerciais. Aplica-se a visitantes, administradores, vendedores, clientes e demais pessoas cujos dados apareçam nos conteúdos tratados.

O produto está inicialmente em fase de demonstração com dados fictícios. A integração real com WhatsApp não está habilitada nesta etapa. Esta Política deverá ser atualizada antes de qualquer coleta real de conversas.

## 2. Quem decide o tratamento

A definição de controlador e operador depende das atividades reais:
- A empresa cliente normalmente será controladora dos dados de vendedores, clientes e conversas quando determinar por que e como esses dados serão utilizados para gestão do atendimento.
- O fornecedor poderá atuar como operador ao hospedar e exibir esses dados sob instruções documentadas do cliente.
- O fornecedor poderá ser controlador independente para dados de cadastro da própria conta, faturamento, suporte, segurança e cumprimento de obrigações legais.

A classificação deverá ser confirmada em cada contrato e não decorre apenas desta redação.

## 3. Categorias de dados

Conforme as funcionalidades efetivamente ativadas, poderão ser tratados:
- dados de conta: nome, e-mail, identificador, organização, função e registros de autenticação;
- dados do vendedor: nome, identificador interno, telefone e vínculo com a organização;
- dados de clientes: nome, número de telefone, identificadores e informações de contato;
- dados de conversa: identificadores externos, participantes, conteúdo textual, direção da mensagem, data/hora, estado de sincronização e metadados;
- mídias: imagens, áudios, vídeos e documentos, somente se essa função for implementada e habilitada;
- dados técnicos: logs de acesso, IP, navegador, dispositivo, eventos de segurança e auditoria;
- dados de consentimento/autorização: versão do aviso, usuário, data/hora, conta relacionada e ação registrada.

Mensagens podem conter incidentalmente dados sensíveis, dados de terceiros ou informações de crianças. O cliente deve evitar esse tratamento sempre que não for necessário. O fornecedor não deve presumir que a existência de uma conversa autoriza qualquer uso secundário.

## 4. Finalidades

Os dados poderão ser usados estritamente para:
- autenticar usuários e administrar permissões;
- associar vendedor, cliente e conversa;
- apresentar histórico de mensagens e metadados autorizados;
- permitir pesquisa, filtros e acompanhamento de qualidade do atendimento;
- proteger a Plataforma, investigar incidentes e prevenir abuso;
- prestar suporte, manter registros técnicos e cumprir obrigações legais.

Não utilizar conversas para publicidade própria, venda de dados, treinamento de modelos de IA ou finalidades incompatíveis sem base legal, transparência e avaliação específicas. Não realizar análise automatizada de desempenho ou perfilamento fora do escopo contratado e informado.

## 5. Bases legais

A hipótese legal deve ser determinada pelo controlador para cada finalidade e categoria de titular. Não se declara que o consentimento do vendedor, isoladamente, legitima o tratamento de todas as mensagens e dados dos clientes que participam das conversas.

Dependendo do caso concreto, o controlador poderá avaliar execução de contrato, cumprimento de obrigação legal/regulatória, exercício regular de direitos ou legítimo interesse, entre outras hipóteses previstas na LGPD. Legítimo interesse exige avaliação documentada de finalidade, necessidade, expectativas, impactos e salvaguardas, e não se aplica a dados pessoais sensíveis. Consentimento deve ser livre, informado, inequívoco, específico e revogável quando utilizado como base legal.

O cliente é responsável por documentar a base legal aplicável e fornecer avisos aos titulares. O fornecedor prestará informações razoáveis para apoiar essa obrigação.

## 6. Origem dos dados e WhatsApp

Na fase inicial, a interface usa dados demonstrativos fictícios. Se uma integração vier a ser aprovada, os dados poderão ser recebidos de uma conta autorizada e de participantes de conversas. O método de conexão, escopo, permissões, limitações e provedores serão informados antes da ativação.

Informar um telefone não realiza autenticação. A Plataforma não deve acessar contas por meio de sessão, QR Code, automação ou biblioteca de terceiros sem avaliação e autorização compatíveis com os termos do provedor. A utilização de meios não oficiais não é presumida como permitida.

## 7. Compartilhamento

Os dados poderão ser compartilhados apenas:
- com usuários da mesma organização que tenham autorização e necessidade de acesso;
- com fornecedores de infraestrutura e suporte que atuem sob contrato e instruções adequadas;
- com autoridades, quando houver obrigação legal ou ordem válida;
- para proteger direitos, segurança e integridade, dentro dos limites legais.

A lista de suboperadores, países de processamento, finalidades e mecanismos de transferência internacional deverá ser publicada em [URL/ANEXO] antes do uso real. Não declarar residência exclusiva no Brasil sem confirmação contratual.

## 8. Segurança

São requisitos do produto: controle de acesso por organização, menor privilégio, validação no servidor, proteção contra acesso entre tenants, segredos fora do frontend, registro de eventos administrativos, criptografia em trânsito, proteção de backups e processo de resposta a incidentes.

Esta seção descreve compromissos e requisitos, não uma certificação. Somente declarar como implementados os controles efetivamente implantados e testados.

## 9. Retenção e exclusão

Os dados serão mantidos pelo período necessário às finalidades e obrigações aplicáveis, conforme a [Política de Retenção e Exclusão](DATA-RETENTION-AND-DELETION.md) e o contrato com o cliente. Os prazos concretos ainda precisam ser definidos antes da entrada em produção.

Desconectar uma conta interrompe futuras coletas/sincronizações, mas não implica necessariamente exclusão automática dos dados já armazenados. A exclusão seguirá fluxo documentado, incluindo cópias de segurança, registros legais e pedidos de titulares.

## 10. Direitos dos titulares

Nos termos da LGPD, titulares podem solicitar confirmação e acesso, correção, anonimização, bloqueio ou eliminação quando cabível, portabilidade nos termos da regulamentação, informação sobre compartilhamento, revogação do consentimento e revisão de decisões automatizadas, quando aplicável.

Pedidos devem ser encaminhados a [CANAL]. Se o fornecedor atuar como operador, encaminhará o pedido ao controlador responsável e prestará assistência contratualmente prevista. A identidade do solicitante poderá ser verificada de forma proporcional para evitar divulgação indevida.

## 11. Crianças e adolescentes

A Plataforma não foi desenhada para tratar dados de crianças ou adolescentes. O cliente deve impedir a inclusão desses dados, salvo se houver necessidade legítima, avaliação específica do melhor interesse, hipótese legal e salvaguardas adequadas. Se forem identificados dados desse tipo sem justificativa, o caso deverá ser escalado para avaliação e eventual restrição ou exclusão.

## 12. Cookies e tecnologias semelhantes

[DESCREVER COOKIES E SDKs REALMENTE UTILIZADOS, FINALIDADE, DURAÇÃO, TERCEIROS E MECANISMO DE ESCOLHA. NÃO PUBLICAR ESTA SEÇÃO SEM INVENTÁRIO TÉCNICO.]

## 13. Alterações

Esta Política será atualizada quando houver mudanças relevantes no produto, nos dados tratados, nas finalidades, nos fornecedores ou na legislação. A versão e a data de vigência ficarão disponíveis em [URL].

## 14. Contato

Controlador: [RAZÃO SOCIAL/CNPJ/ENDEREÇO].  
Privacidade: [E-MAIL].  
Encarregado: [NOME/CONTATO, QUANDO APLICÁVEL].

---

**Importante:** esta minuta não substitui avisos próprios do cliente aos vendedores e clientes, nem o mapeamento das operações de tratamento, o registro de operações, a avaliação de impacto quando necessária ou a análise de base legal.
