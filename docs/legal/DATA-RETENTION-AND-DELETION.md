# Política de Retenção, Desconexão e Exclusão de Dados

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial:** os prazos seguem indefinidos (`[DEFINIR]`) e a matriz da Seção 2 descreve mídias com finalidade “Visualização autorizada” — o código atual já inclui mídia em bucket privado e exclusão de dados via RPC do serviço.

**Status:** minuta operacional. Prazos abaixo não estão definidos e devem ser aprovados antes de dados reais entrarem no sistema.

## 1. Princípio

Manter dados pessoais apenas pelo tempo necessário para finalidades informadas, obrigações legais e exercício regular de direitos. Não manter histórico indefinidamente por conveniência.

## 2. Matriz de retenção a aprovar

| Categoria | Finalidade | Prazo proposto | Evento inicial | Destino |
|---|---|---|---|---|
| Conta e perfil | Autenticação e gestão | [DEFINIR] | Encerramento da conta | Exclusão/anonimização, salvo obrigação |
| Conversas e mensagens | Acompanhamento contratado | [DEFINIR] | Recepção/importação | Exclusão ou exportação ao fim do contrato |
| Mídias | Visualização autorizada | [DEFINIR] | Importação | Exclusão conforme política específica |
| Logs de auditoria | Segurança e responsabilização | [DEFINIR] | Geração do evento | Expurgo/anonimização |
| Registros de consentimento/autorização | Evidenciar manifestação | [DEFINIR] | Registro | Guarda limitada e justificada |
| Backups | Recuperação de desastre | [DEFINIR] | Backup | Expiração automática |
| Faturamento/contratos | Obrigações legais | Conforme legislação aplicável | Documento emitido | Guarda legal |

Os prazos devem considerar necessidade, legislação aplicável, contratos, riscos e capacidade real de exclusão. Não preencher com prazo arbitrário.

## 3. Desconexão

Desconectar uma conta deve:
1. impedir novas coletas e sincronizações;
2. revogar credenciais/sessões controladas pela aplicação;
3. registrar data, ator e conta afetada;
4. manter acesso administrativo apenas quando necessário e autorizado;
5. iniciar o procedimento de exportação ou exclusão escolhido pelo controlador.

Desconexão não significa, por si só, exclusão imediata de dados já armazenados. A interface deve explicar isso claramente.

## 4. Solicitação de exclusão

O pedido deverá ser autenticado e registrado. O responsável deve:
- identificar a organização e os dados envolvidos;
- determinar se o solicitante é titular, representante ou controlador autorizado;
- avaliar obrigações de retenção e exercício regular de direitos;
- excluir ou anonimizar o que não precisar ser mantido;
- documentar exceções, fundamento e prazo;
- confirmar o resultado ao solicitante, sem revelar dados de terceiros.

Quando o fornecedor for operador, a decisão e instrução serão do controlador, salvo obrigações próprias do fornecedor.

## 5. Backups

Dados excluídos de bases ativas podem permanecer temporariamente em backups protegidos até o ciclo de expiração definido. Backups não devem ser usados para restaurar seletivamente dados já excluídos; após restauração, reaplicar a lista de exclusões quando tecnicamente possível. Definir e testar prazo de expiração [PREENCHER].

## 6. Exportação e portabilidade

Oferecer exportação autenticada e limitada à organização solicitante, em formato documentado. Não incluir dados de outras organizações. Validar permissões e registrar exportações. Portabilidade legal deve seguir regulamentação aplicável e não ser confundida automaticamente com qualquer exportação administrativa.

## 7. Encerramento de contrato

Definir no contrato:
- janela para exportação;
- prazo de eliminação em produção;
- ciclo máximo de expiração de backups;
- dados que precisam ser retidos por obrigação legal;
- formato e confirmação de exclusão;
- destino de logs e evidências de auditoria.

## 8. Verificação

Executar testes regulares de exclusão em tabelas, storage, índices, caches, filas e integrações. Uma exclusão na interface não comprova remoção de todas as cópias.
