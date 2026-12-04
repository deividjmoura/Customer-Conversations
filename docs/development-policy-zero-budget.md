# Política de desenvolvimento — orçamento zero

Esta política é obrigatória para pessoas e agentes que trabalhem neste repositório.

## Regra principal

Desenvolver, validar e concluir as melhorias utilizando exclusivamente os recursos gratuitos já disponíveis. Não criar ou contratar infraestrutura adicional nem iniciar serviços que possam gerar cobrança.

É proibido, sem autorização expressa do responsável pelo projeto:

- Criar um novo projeto Railway;
- Criar ou contratar um projeto Supabase pago;
- Criar um segundo ambiente de produção ou staging hospedado;
- Provisionar infraestrutura adicional com cobrança;
- Contratar serviços externos pagos para testes.

## Recursos permitidos

- Branches Git temporárias para desenvolvimento. Uma branch não é um ambiente hospedado e não deve ser conectada a um novo serviço de produção;
- GitHub Actions dentro da cota gratuita disponível;
- Testes locais, incluindo Docker e PostgreSQL local, quando necessários;
- Supabase CLI e Supabase local para validar migrations, quando compatíveis;
- Testes automatizados unitários, de integração, regressão, segurança, RLS e isolamento multi-tenant.

Se um recurso gratuito tiver limite de uso, não habilitar cobrança automática nem exceder o limite deliberadamente.

## Fluxo obrigatório

1. Atualizar a branch de trabalho a partir da `main` e manter o escopo isolado.
2. Implementar e executar localmente os testes aplicáveis.
3. Validar migrations em ambiente local descartável, incluindo ordem, aplicação desde uma base limpa, compatibilidade, privilégios, RLS e isolamento entre organizações.
4. Executar os workflows de CI do GitHub Actions e corrigir as falhas no SHA mais recente da branch.
5. Revisar o diff, os riscos de deploy e a estratégia de recuperação antes de abrir ou concluir o PR.
6. Após CI aprovado e revisão, integrar à `main`.
7. Publicar pelas integrações Railway e Supabase **já existentes**, seguindo o fluxo de produção atual. A branch temporária não deve criar nem pressupor outro ambiente hospedado.

## Proteção de produção e migrations

- Nunca executar testes destrutivos em produção.
- Nunca usar o banco de produção como ambiente de teste ou auditoria.
- Nunca aplicar migration diretamente em produção sem validar previamente sua segurança, compatibilidade, ordem, impacto nos dados, privilégios/RLS e possibilidade real de recuperação.
- Preferir migrations aditivas e retrocompatíveis. Documentar operações que não possam ser revertidas automaticamente e preparar procedimento de recuperação antes do deploy.
- Não apagar, recriar ou modificar dados reais para fazer testes passarem.
- Se a validação local revelar risco ou divergência no histórico de migrations, interromper a etapa de publicação e investigar; não contornar a proteção aplicando SQL manualmente em produção.

## Quando uma etapa parecer exigir pagamento

Interromper somente essa etapa. Explicar qual validação está bloqueada, por que os recursos existentes não bastam e apresentar uma alternativa gratuita (por exemplo, PostgreSQL local, Supabase CLI, mocks controlados ou testes de contrato). Solicitar autorização antes de qualquer gasto ou provisionamento.

## Comunicação obrigatória nos PRs e relatórios

Informar:
- quais testes foram executados localmente e seus resultados;
- o resultado dos checks de CI e o SHA exato validado;
- se migrations foram testadas localmente e como;
- quais etapas ainda não foram verificadas;
- riscos, limitações e plano de recuperação;
- confirmação de que não foi criada infraestrutura adicional nem executado teste destrutivo em produção.

**Critério de conclusão:** melhorias entregues com testes locais e CI aprovados, integradas à `main` e publicadas pelos serviços existentes, sem aumento do custo atual de infraestrutura.
