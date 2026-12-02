# Documentação jurídica, privacidade e segurança

> **Status: rascunho operacional para revisão.** Estes documentos são modelos iniciais do Customer-Conversations. Não constituem parecer jurídico, não substituem análise do caso concreto e não devem ser publicados como versão final antes do preenchimento dos campos pendentes e da revisão por profissional habilitado.

## Índice

| Documento | Finalidade |
|---|---|
| [Termos de Uso](TERMS-OF-USE.md) | Regras de acesso e uso da plataforma |
| [Política de Privacidade](PRIVACY-POLICY.md) | Transparência sobre dados pessoais tratados |
| [Aviso e autorização de conexão](WHATSAPP-CONNECTION-CONSENT.md) | Explicar a conexão e registrar a autorização do titular da conta |
| [Acordo de Tratamento de Dados](DATA-PROCESSING-AGREEMENT.md) | Distribuir obrigações entre cliente-controlador e fornecedor-operador, quando essa classificação corresponder à realidade |
| [Política de Segurança](SECURITY-POLICY.md) | Controles técnicos e organizacionais mínimos |
| [Retenção e exclusão](DATA-RETENTION-AND-DELETION.md) | Ciclo de vida, desconexão, exportação e eliminação |
| [Resposta a incidentes](INCIDENT-RESPONSE.md) | Triagem, contenção, comunicação e registro |
| [Uso aceitável](ACCEPTABLE-USE.md) | Condutas proibidas e limites do produto |
| [Checklist de publicação](LEGAL-REVIEW-CHECKLIST.md) | Decisões e dados que precisam ser definidos antes do lançamento |

## Premissas originais dos rascunhos (fase somente-leitura)

> **Classificação:** lista registrada quando o produto era uma demonstração
> somente-leitura, **preservada verbatim como contexto histórico dos
> rascunhos** — não descreve o código atual e não afirma operação em produção.
> **Premissas 1–3:** superadas pelo código (que já implementa integração real
> com WhatsApp, conexão multi-conta e fluxo próprio de pareamento).
> **Premissa 4:** segue válida (a automação não oficial permanece risco
> pendente de avaliação técnica, contratual e jurídica).
> **Premissas 5 e 6:** **seguem aplicáveis como requisitos vigentes** — não
> estão “superadas”: identificação/separação de dados fictícios e a proibição
> de credenciais/tokens/sessões de WhatsApp no navegador e de segredos no
> frontend continuam obrigatórias; o código atual é construído para observá-las
> (sessões do WhatsApp residem no serviço Baileys; chaves de serviço não são
> expostas ao frontend). Ver seção **Pendências de revisão** abaixo.

1. A primeira entrega é uma interface de demonstração com dados fictícios. Não há integração real com WhatsApp nesta etapa.
2. A plataforma será de **visualização somente leitura**. Não deve enviar, responder, iniciar, editar, apagar, reagir ou encaminhar mensagens.
3. Informar um número de telefone não autentica nem conecta uma conta. Qualquer conexão futura exigirá um fluxo de autenticação/autorização próprio, explicado antes da execução.
4. Não se assume que bibliotecas não oficiais, automação de WhatsApp Web ou conexão por QR Code sejam autorizadas pelo WhatsApp. A integração só poderá avançar após avaliação técnica, contratual e de conformidade.
5. Dados fictícios devem estar claramente identificados e separados dos dados reais.
6. Não usar credenciais, tokens ou sessões do WhatsApp no navegador. Não expor segredos nem chaves administrativas do banco no frontend.

## Classificação dos papéis LGPD

A classificação depende de quem efetivamente decide as finalidades e os meios essenciais do tratamento, e não apenas do nome usado no contrato. No cenário pretendido, o cliente empresarial tende a ser controlador dos dados das conversas e o fornecedor da plataforma pode atuar como operador, se tratar esses dados sob instruções documentadas do cliente. O fornecedor poderá ser controlador independente para tratamentos próprios, como cadastro, faturamento, segurança e prevenção a fraude. Validar essa matriz antes de assinar o DPA.

## Como usar

- Substitua todos os campos `[PREENCHER]` por dados verdadeiros.
- Remova opções que não correspondam ao produto efetivamente implementado.
- Não declare controles como ativos antes de sua implementação e teste.
- Não publique promessas de prazo de retenção, exclusão, criptografia, disponibilidade ou residência de dados sem evidência operacional e contratos com fornecedores.
- Mantenha versão, data de vigência e histórico de alterações de cada documento.

## Fontes oficiais de referência

- LGPD, Lei nº 13.709/2018 (texto compilado): https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm
- ANPD, direitos dos titulares: https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares
- ANPD, guia de legítimo interesse: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_orientativo_hipoteses_legais_tratamento_de_dados_pessoais_legitimo_interesse
- ANPD, comunicação de incidentes: https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis
- Termos de Serviço do WhatsApp: https://www.whatsapp.com/legal/terms-of-service
- Política de Mensagens do WhatsApp Business: https://business.whatsapp.com/policy

---
Última atualização: 2026-12-01. Versão: 0.1-draft.

---

## Pendências de revisão (2026-12-02)

> Registradas na consolidação destes documentos ao repositório principal.
> Os textos das minutas foram preservados **verbatim** nesta consolidação;
> foi adicionado ao topo de **cada minuta** um **aviso explícito de
> desatualização** (bloco ⚠️), sem alteração do texto original.

As premissas descritas neste README refletem a fase inicial do produto
("visualização somente leitura", "sem integração real com WhatsApp"). O
**código deste repositório** já implementa, com testes automatizados:
conexão multi-conta WhatsApp (Baileys), pareamento por código, envio de
mensagens de texto pelo painel, mídias (imagem/áudio/vídeo/documento), CRM
com notas/etiquetas/respostas rápidas e auditoria de acesso administrativo.
**Onde e se essas funcionalidades operam em produção não é afirmado por este
documento** — a verificação cabe a quem tem acesso ao ambiente. Pontos que
**exigem revisão jurídica profissional** antes de qualquer publicação:

1. Termos/Privacidade: descrever o tratamento real (mensagens, mídias,
   contatos, logs de acesso) e a base legal de cada tratamento.
2. Consentimento de conexão WhatsApp: refletir o fluxo real de pareamento
   por código e as regras de uso da conta (incluindo riscos de automação não
   oficial — ver premissa 4, que segue válida).
3. Retenção/exclusão: alinhar com o ciclo implementado no código
   (desconexão vs exclusão de cadastro, exclusão segura via RPC do serviço,
   mídia no bucket privado).
4. DPA/matriz de papéis LGPD: validar controlador/operador no cenário atual.
5. Preencher os campos pendentes listados em
   [LEGAL-REVIEW-CHECKLIST.md](./LEGAL-REVIEW-CHECKLIST.md).
