# Segurança e modelo de acesso

## Escopo

O Customer Conversations é um visualizador administrativo de conversas.
O navegador não deve gravar mensagens, conversas ou cadastros de clientes.
A ingestão futura deverá ocorrer por um serviço confiável, fora do cliente.

## Fronteiras de segurança

- Supabase Auth identifica o usuário.
- Cada novo cadastro recebe uma organização própria pela trigger
  `handle_new_user`.
- RLS filtra registros pela organização retornada pelo helper
  `private.current_org_id()`.
- A view `conversation_summaries` usa `security_invoker = true`.
- O cliente recebe somente a chave pública anon; service role nunca
  deve ser enviada ao navegador.
- A auditoria valida que a conversa pertence à organização do usuário.

## Matriz de privilégios

| Recurso | anon | authenticated |
| --- | --- | --- |
| Ler tabelas/views públicas | Não | Sim, sujeito a RLS |
| Inserir/alterar/excluir conversas | Não | Não |
| Inserir/alterar/excluir mensagens | Não | Não |
| Alterar role ou organização do perfil | Não | Não |
| Alterar `profiles.full_name` | Não | Sim, somente o próprio perfil via RLS |
| Gravar auditoria | Não | Apenas via RPC `record_admin_access` |

O papel `service_role` é privilegiado e ignora RLS. Ele não deve ser
usado no navegador nem adicionado a variáveis `NEXT_PUBLIC_*`.

## Migrations de segurança e desempenho

- `0006_security_hardening_readonly.sql`: isolamento de tenant,
  mensagens somente leitura, signup com organização exclusiva e
  auditoria validada por organização.
- `0007_profile_least_privilege.sql`: atualização somente da coluna
  `full_name` do próprio perfil.
- `0008_readonly_client_privileges.sql`: remove grants amplos de
  `anon` e de escrita de `authenticated`.
- `0009_private_rls_helpers_readonly.sql`: move o helper de tenant
  para `private`, elimina políticas administrativas de escrita
  incompatíveis com o escopo read-only e otimiza os predicados RLS.
- `0010_index_remaining_foreign_keys.sql`: adiciona índices para
  chaves estrangeiras sem cobertura.

## Verificação realizada no projeto conectado

Em 1º de dezembro de 2026:
- RLS habilitado nas oito tabelas públicas.
- View `conversation_summaries` confirmada com
  `security_invoker = true`.
- Nenhum privilégio de tabela concedido a `anon`.
- `authenticated` possui somente SELECT nas tabelas/views públicas.
- A coluna `profiles.full_name` permite UPDATE; `role` e
  `organization_id` não permitem.
- Helper de tenant localizado no schema `private`; função pública
  antiga removida.
- Políticas antigas de escrita administrativa removidas.
- Índices adicionados às quatro chaves estrangeiras apontadas pelo linter.
- Nenhum registro de organização, usuário, cliente, conversa ou
  mensagem foi encontrado no banco.

O linter do Supabase não reporta mais políticas permissivas duplicadas,
nem helper de tenant SECURITY DEFINER exposto no schema público. Resta
um aviso de segurança para a RPC `record_admin_access`, que é
intencional: a aplicação precisa registrar visualizações sem conceder
INSERT direto na tabela de auditoria. A função valida a identidade e
a organização da conversa antes de gravar.

Os avisos de índices não utilizados são esperados neste momento porque
o banco ainda está vazio; não remova índices apenas por essa métrica.

As verificações de privilégios foram feitas no catálogo do PostgreSQL
com `has_table_privilege` e `has_column_privilege`. Isso confirma os
grants, mas não substitui testes end-to-end com dois usuários reais
em organizações distintas.

## Limites ainda pendentes

- Criar dois usuários de teste e executar teste negativo de isolamento
  entre organizações.
- Configurar e testar os redirects de Auth no domínio final.
- Implementar o conector WhatsApp em ambiente separado, com segredo
  server-side e validação de assinatura.
- Testar upload/entrega de mídias com URLs privadas e expiração.
- Definir retenção, exclusão e exportação de dados pessoais antes de
  receber conversas reais.
