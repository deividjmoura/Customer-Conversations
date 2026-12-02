# Segurança e modelo de acesso

## Escopo

O Customer Conversations é um visualizador administrativo de conversas.
O navegador não grava mensagens, conversas ou cadastros de clientes.
A ingestão ocorre por um serviço Baileys independente, fora do cliente web,
usando RPCs restritas ao papel `service_role`.

As únicas escritas permitidas ao cliente autenticado são de organização
(meta-dados do próprio tenant) e não tocam no histórico:

- etiquetas (`conversation_tags`) e vínculos conversa↔etiqueta
  (`conversation_tag_links`), com RLS que valida organização da etiqueta,
  da conversa e do usuário;
- respostas rápidas (`quick_replies`) da própria organização;
- leitura de conversa via RPC `mark_conversation_read` (zera contador).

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
| Criar/editar/excluir etiquetas e vínculos | Não | Sim, apenas na própria organização (RLS) |
| Criar/editar/excluir respostas rápidas | Não | Sim, apenas na própria organização (RLS) |
| Zerar não lidas | Não | Sim, via RPC `mark_conversation_read` |
| Alterar role ou organização do perfil | Não | Não |
| Alterar `profiles.full_name` | Não | Sim, somente o próprio perfil via RLS |
| Gravar auditoria | Não | Apenas via RPC `record_admin_access` |

O papel `service_role` é privilegiado e ignora RLS. Ele existe somente nas variáveis privadas do serviço Railway Baileys; nunca no navegador e nunca em variáveis `NEXT_PUBLIC_*`.
- A migration `0011_baileys_ingestion.sql` expõe duas RPCs apenas para `service_role`. A RPC de ingestão deriva organização e vendedor da conexão cadastrada, rejeita conexão inválida e atualiza `unread_count` somente quando a mensagem é realmente inserida.
- A unicidade `(organization_id, customer_id, whatsapp_connection_id)` impede conversas duplicadas; `(conversation_id, external_message_id)` torna a ingestão idempotente.
- A sessão Baileys é mantida em volume persistente privado na Railway. Nunca versionar credenciais, QR/códigos de pareamento ou o conteúdo do volume.

## Dependências

- `@supabase/supabase-js` 2.120.0 e `@supabase/ssr` 0.12.7 (atualizados para
  corrigir GHSA-8r88-6cj9-9fh5, roteamento inseguro em `auth-js`). O middleware
  passou a aplicar os cabeçalhos `Cache-Control`/`Pragma`/`Expires` devolvidos
  por `setAll`, evitando cache compartilhado de respostas com cookie de sessão.
- Vulnerabilidades restantes aceitas e documentadas: `postcss` empacotado pelo
  Next 15 (correção exige Next 16; uso apenas em build, sem exposição a CSS de
  terceiros em runtime) e `vitest`/`tinypool` (dependências de teste, não
  executadas em produção). Reavaliar ao subir de Next major.

## Migrations de segurança e desempenho

- `0016`–`0019`: ciclo de vida por conexão (`auto_connect`), RPCs
  administrativas de desconectar/reconectar, listagem restrita ao
  `service_role`, etiquetas, respostas rápidas, origem das mensagens
  (`live`/`history`) e paginação por cursor. Todas aditivas; nenhuma apaga
  dados. A RPC de ingestão anterior permanece para rollback.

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
- `0011_baileys_ingestion.sql`: cria ingestão confiável por RPC, com validação de conexão, isolamento de tenant, deduplicação e atualização atômica de não lidas.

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
- Um usuário administrador de teste foi criado pelo Supabase Auth;
  a trigger criou um perfil e uma organização exclusiva.
- Não existem clientes, vendedores, conexões WhatsApp, conversas,
  mensagens ou eventos de auditoria.
- Teste transacional de isolamento executado como papel
  `authenticated`, usando o UUID do usuário real e uma organização
  temporária de outra origem: o usuário viu exatamente uma organização
  e um perfil (os próprios), viu a própria organização e não viu a
  organização temporária. A transação foi revertida; nenhum dado de
  teste permaneceu no banco.

O linter do Supabase reporta dois avisos de segurança:
- `record_admin_access` é uma RPC SECURITY DEFINER executável por
  usuários autenticados. Isso é intencional no modelo atual para
  registrar visualizações sem conceder INSERT direto na tabela de
  auditoria. A função valida a identidade e a organização da conversa.
  Ainda assim, a superfície pública deve ser revista antes de produção.
- A proteção contra senhas vazadas está desativada no projeto Auth.
  A documentação Supabase informa que essa opção depende do plano Pro
  ou superior; habilite-a em Auth → Settings quando disponível.

Os avisos de índices não utilizados são esperados enquanto as tabelas
de conversas permanecem vazias; não remova índices apenas por essa métrica.

As verificações de privilégios foram feitas no catálogo do PostgreSQL
com `has_table_privilege` e `has_column_privilege`. O teste RLS acima
foi executado com o papel autenticado e a identidade do usuário real,
mas não substitui um teste end-to-end com duas contas reais.

## Limites ainda pendentes

- Testar isolamento ponta a ponta com duas contas reais em organizações
  distintas.
- Configurar e testar os redirects de Auth no domínio final.
- Aplicar e validar a migration `0011_baileys_ingestion.sql` no projeto conectado.
- Configurar serviço Railway, volume persistente, segredo `service_role` e pareamento controlado.
- Testar recebimento real e isolamento entre organizações antes de liberar uso interno.
- Testar upload/entrega de mídias com URLs privadas e expiração.
- Definir retenção, exclusão e exportação de dados pessoais antes de
  receber conversas reais.

## Documentos legais relacionados

Política de Segurança, resposta a incidentes, uso aceitável, retenção e
exclusão e checklist de revisão jurídica vivem em
[docs/legal/](./docs/legal/README.md) (rascunhos operacionais pendentes de
revisão profissional — não constituem parecer jurídico).
