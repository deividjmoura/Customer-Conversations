# Plano de Resposta a Incidentes de Segurança

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial:** responsável e canais seguem `[PREENCHER]`; o escopo do código já inclui sessões WhatsApp conectadas e credenciais de serviço.

**Responsável primário:** [NOME/FUNÇÃO/CONTATO]  
**Canal interno de emergência:** [PREENCHER]  
**Canal para clientes:** [PREENCHER]  
**Versão:** 0.1-draft

## 1. Objetivo

Detectar, conter, investigar e tratar incidentes que afetem dados pessoais, contas, conversas, credenciais ou disponibilidade do Customer-Conversations.

## 2. Exemplos

- acesso a conversas por usuário ou organização não autorizada;
- vazamento de credenciais, tokens, QR Codes ou sessões;
- exposição pública de bucket, banco, backup ou log;
- falha de RLS ou autorização que permita acesso cruzado;
- malware ou comprometimento de infraestrutura;
- perda, alteração ou exclusão indevida de dados;
- comprometimento de fornecedor ou suboperador.

Vulnerabilidade sem exploração não é automaticamente incidente com dados pessoais, mas deve ser triada e corrigida.

## 3. Etapas

### 3.1 Detecção e registro
Registrar horário, quem reportou, sistemas afetados, evidências iniciais e medidas tomadas. Preservar logs e evidências sem ampliar exposição.

### 3.2 Triagem
Determinar se houve incidente confirmado, se envolve dados pessoais, categorias e volume aproximado, titulares potencialmente afetados, período, origem, possibilidade de acesso/exfiltração e risco ou dano relevante.

### 3.3 Contenção
Revogar sessões e tokens comprometidos, bloquear acessos, isolar serviços, corrigir permissões, desabilitar integrações afetadas e preservar evidências. Priorizar evitar novos acessos.

### 3.4 Investigação e recuperação
Identificar causa raiz, escopo, impacto, dados afetados, titulares, persistência e medidas corretivas. Restaurar a operação somente após validação de segurança.

### 3.5 Comunicação
Se o fornecedor atuar como operador, avisar o controlador sem demora injustificada, conforme DPA, com dados suficientes para avaliação. O controlador deverá avaliar comunicação à ANPD e aos titulares conforme LGPD e regulamentação vigente.

A orientação atual da ANPD prevê comunicação pelo controlador em até **três dias úteis** para incidente confirmado que envolva dados pessoais e possa acarretar risco ou dano relevante, observadas regras e exceções aplicáveis. Confirmar a regulamentação vigente no momento do incidente. Se as informações estiverem incompletas, avaliar comunicação preliminar e complementação nos termos regulamentares.

### 3.6 Pós-incidente
Documentar linha do tempo, decisões, causa raiz, impacto, comunicações, medidas e responsáveis. Criar ações corretivas com prazo e acompanhar conclusão.

## 4. Conteúdo mínimo da notificação interna ao controlador

- data/hora da detecção e período estimado;
- descrição do incidente e sistemas afetados;
- categorias e volume estimado de dados;
- tipos de titulares envolvidos;
- medidas de segurança existentes;
- riscos e consequências prováveis;
- contenção e mitigação já realizadas;
- informações ainda desconhecidas;
- ponto de contato e próxima atualização.

## 5. Papéis

| Papel | Responsabilidade |
|---|---|
| Líder de incidente | Coordenar resposta e decisões |
| Engenharia | Contenção, investigação e correção |
| Segurança/privacidade | Avaliar dados, riscos e obrigações |
| Jurídico/encarregado | Orientar comunicação e direitos |
| Atendimento | Comunicar clientes conforme instruções aprovadas |
| Controlador cliente | Decidir e realizar comunicações legais que lhe competem |

Uma mesma pessoa pode acumular papéis em equipe pequena, mas as responsabilidades precisam estar atribuídas previamente.

## 6. Exercícios

Realizar simulação periódica de vazamento de credencial e falha de isolamento entre organizações. Registrar tempo de detecção, contenção, comunicação e recuperação.

## 7. Referência oficial

ANPD — Comunicação de Incidente de Segurança: https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis
