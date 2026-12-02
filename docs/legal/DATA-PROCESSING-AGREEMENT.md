# Acordo de Tratamento de Dados Pessoais (DPA)

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial** (trechos da era somente-leitura que não descrevem o código atual):
> **§2** — o escopo do Operador (“hospedar, autenticar, organizar, armazenar, proteger e exibir”) não prevê o **envio/transmissão de mensagens** que o código implementa em nome da conta conectada;
> **§4** — a vedação “não solicitar funções de envio ou alteração de mensagens dentro do escopo somente leitura” pressupõe um escopo que não existe mais no código;
> **Anexo I** — Finalidade (“Visualização e acompanhamento”) e Operações (sem envio/transmissão) descrevem a fase somente-leitura; a linha “Sistemas” foi **editada nesta consolidação** (removida a referência operacional a provedor de hospedagem anterior — Vercel —; fornecedores, funções e localização seguem **pendentes de confirmação**);
> **Anexo II** — suboperadores em branco: nenhum fornecedor (incluindo hospedagem e a automação não oficial do WhatsApp) está presumido como aprovado.

**Status:** minuta contratual para revisão jurídica  
**Versão:** 0.1-draft  
**Controlador/Cliente:** [RAZÃO SOCIAL, CNPJ, ENDEREÇO]  
**Operador/Fornecedor:** [RAZÃO SOCIAL, CNPJ, ENDEREÇO]  
**Contrato principal:** [IDENTIFICAR]  
**Início:** [DATA]

## 1. Objeto e prevalência

Este instrumento disciplina o tratamento de dados pessoais realizado pelo Operador em nome do Controlador para fornecer o Customer-Conversations. Em caso de conflito sobre proteção de dados, prevalecerá este DPA na extensão necessária, sem afastar obrigações legais.

A qualificação das partes deve refletir a atividade real. Se o fornecedor decidir finalidades próprias ou meios essenciais de determinada operação, será controlador dessa operação, e não operador por mera declaração contratual.

## 2. Instruções e finalidade

O Operador tratará dados apenas para hospedar, autenticar, organizar, armazenar, proteger e exibir dados necessários ao serviço, seguindo instruções documentadas do Controlador e o escopo contratado.

É vedado usar o conteúdo de conversas para publicidade própria, venda de dados, treinamento de modelos, enriquecimento de bases ou finalidade incompatível, salvo instrução válida, base legal e transparência específicas.

O Operador informará ao Controlador se entender que uma instrução viola a legislação aplicável, suspendendo a operação afetada quando necessário para evitar tratamento ilícito.

## 3. Categorias de dados e titulares

Categorias potenciais: dados de conta e autenticação, identificação e contato de vendedores, clientes e participantes, números de telefone, mensagens, metadados, mídias habilitadas, logs e registros de auditoria.

Titulares potenciais: administradores, empregados/vendedores, clientes, representantes e terceiros mencionados nas conversas.

A lista efetiva deve constar no Anexo I e ser atualizada antes de ativar novos tipos de dados ou finalidades.

## 4. Obrigações do Controlador

O Controlador deverá:
- definir e documentar finalidades e bases legais;
- fornecer avisos de privacidade e atender direitos dos titulares;
- garantir que possui autoridade para instruir o tratamento;
- limitar os dados ao mínimo necessário;
- definir regras de acesso dos seus usuários;
- avaliar impactos trabalhistas, comerciais e de privacidade;
- informar instruções, restrições e prazos de retenção;
- não solicitar funções de envio ou alteração de mensagens dentro do escopo somente leitura.

## 5. Obrigações do Operador

O Operador deverá:
- tratar dados conforme instruções documentadas;
- assegurar confidencialidade de pessoas autorizadas;
- implementar medidas técnicas e organizacionais proporcionais ao risco;
- restringir acesso por necessidade e menor privilégio;
- manter registros de operações sob sua responsabilidade;
- auxiliar o Controlador em solicitações de titulares e obrigações de segurança;
- notificar incidentes sem demora injustificada, conforme cláusula 9;
- não contratar suboperadores sem mecanismo de autorização previsto neste DPA;
- eliminar ou devolver dados ao término, conforme instrução e exceções legais;
- disponibilizar informações razoáveis para demonstrar cumprimento, respeitando segredos e segurança.

## 6. Suboperadores

Suboperadores previstos: [LISTAR PROVEDOR, SERVIÇO, FINALIDADE, PAÍS E TIPO DE DADO]. Nenhum fornecedor deve ser presumido como aprovado sem análise de contrato, segurança, transferência internacional e localização efetiva.

O Operador notificará mudanças relevantes com antecedência de [PRAZO A NEGOCIAR], permitindo objeção fundamentada. O Operador permanecerá responsável pelas obrigações contratuais do suboperador na extensão prevista em lei e contrato.

## 7. Transferência internacional

Qualquer transferência internacional deverá ser identificada, documentada e apoiada em mecanismo válido da LGPD e regulamentação da ANPD, incluindo cláusulas-padrão contratuais quando aplicáveis. Países, destinatários, finalidade e mecanismo devem constar no Anexo II. Não presumir que região selecionada em painel de hospedagem resolve, por si só, todos os fluxos internacionais.

## 8. Direitos dos titulares e assistência

O Operador encaminhará ao Controlador, sem demora injustificada, solicitações recebidas que digam respeito a dados tratados em nome do Controlador. Prestará assistência técnica razoável para localizar, corrigir, exportar, restringir ou excluir dados, conforme instruções e limites legais.

## 9. Incidentes de segurança

O Operador notificará o Controlador **sem demora injustificada** após tomar conhecimento de incidente confirmado envolvendo dados tratados em nome do Controlador, preferencialmente em até [PRAZO OPERACIONAL A NEGOCIAR], com informações disponíveis sobre natureza, dados, titulares, riscos, medidas e evolução.

O Controlador, na condição de responsável legal pela comunicação quando aplicável, avaliará a necessidade de comunicar titulares e ANPD nos prazos regulamentares. O Operador fornecerá informações e cooperação necessárias. O prazo contratual de aviso do Operador não substitui o prazo legal do Controlador.

## 10. Auditoria

Mediante solicitação razoável, o Operador fornecerá evidências de controles, relatórios ou respostas a questionários. Auditorias presenciais ou técnicas deverão ser previamente agendadas, limitadas ao escopo, protegidas por confidencialidade e não poderão comprometer outros clientes ou a segurança do ambiente.

## 11. Retenção, devolução e eliminação

Ao encerrar o serviço, o Operador, conforme escolha documentada do Controlador, disponibilizará exportação por [PRAZO A DEFINIR] e depois eliminará ou anonimizará os dados, salvo retenção exigida por lei ou necessária para exercício regular de direitos. Cópias de segurança serão eliminadas conforme ciclo técnico documentado [PRAZO A DEFINIR].

## 12. Responsabilidade

Cada parte responde por suas obrigações legais e contratuais, considerando sua atuação efetiva e os limites legais. Este DPA não exclui direitos dos titulares nem afasta responsabilidades previstas na LGPD.

## Anexo I — Inventário de tratamento

| Campo | Definição |
|---|---|
| Finalidade | Visualização e acompanhamento de conversas comerciais |
| Operações | Recepção, organização, armazenamento, consulta, exportação autorizada e exclusão |
| Titulares | Vendedores, clientes e participantes de conversas |
| Dados | Identificação, contato, conteúdo, metadados e mídias se habilitadas |
| Frequência | [PREENCHER] |
| Retenção | [PREENCHER após decisão e implementação] |
| Sistemas | [CONFIRMAR PROVEDORES ATUAIS E SUAS FUNÇÕES — HOSPEDAGEM, BANCO DE DADOS, ARMAZENAMENTO DE MÍDIA — NENHUM FORNECEDOR PRESUMIDO COMO APROVADO] |
| Localização | [CONFIRMAR regiões e transferências] |

## Anexo II — Suboperadores e transferências

| Fornecedor | Serviço | Dados | País/região | Mecanismo/contrato | Status |
|---|---|---|---|---|---|
| [PREENCHER] | [PREENCHER] | [PREENCHER] | [PREENCHER] | [PREENCHER] | Pendente |

---
Este modelo precisa ser negociado e revisado juridicamente. Não assinar com anexos em branco.
