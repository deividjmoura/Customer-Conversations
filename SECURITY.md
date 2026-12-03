# Segurança e modelo de acesso

## Escopo

O Customer Conversations é um painel administrativo de atendimento. O navegador não faz escritas diretas em mensagens, conversas ou cadastros de clientes. A ingestão e a persistência outbound são realizadas pelo serviço Baileys fora do cliente web, usando RPCs `service_role`; o envio de texto é solicitado explicitamente por um administrador e autorizado no backend pela RPC escopada `send_outbound_message`.

As escritas diretas via tabelas/RLS continuam limitadas a metadados do tenant e não permitem inserir mensagens. Além delas, o administrador pode solicitar envio de texto pelo fluxo server-side protegido:

- etiquetas (`conversation_tags`) e vínculos conversa↔etiqueta
  (`conversation_tag_links`), com RLS que valida organização da etiqueta,
  da conversa e do usuário;
- respostas rápidas (`quick_replies`) da própria organização;
- workflow da conversa via RPC `update_conversation_workflow` (`SECURITY INVOKER`) e grants somente para `status`, `unread_count` e `updated_at`, com RLS por organização;
- notas de clientes via operações/RPCs CRM `SECURITY INVOKER`, grants colunares e RLS por organização/cliente;
- leitura de conversa via RPC `mark_conversation_read` (zera contador);
- envio explícito de texto pela rota autenticada do painel; `send_outbound_message(conversation_id)` confirma admin, organização da conversa, organização da conexão WhatsApp e organização/telefone do cliente. O backend usa somente os valores retornados pela RPC — nunca telefone ou connection ID enviados pelo navegador.

## Fronteiras de segurança

- Supabase Auth identifica o usuário exclusivamente por e-mail confirmado via link mágico (PKCE em `/auth/callback`), sem senhas.
- Solicitações em `POST /api/auth/magic-link` passam por rate limit persistente e atômico no PostgreSQL (`private.auth_rate_limits` via `public.consume_auth_rate_limit`), executável **exclusivamente** por `service_role` através do cliente administrativo server-side (`src/lib/supabase/admin.ts`, revogado de `public`, `anon` e `authenticated`). O mecanismo armazena apenas digests `HMAC-SHA256` (nunca e-mail ou IP em texto puro), extrai IP somente quando `TRUSTED_PROXY_DEPTH` / `TRUST_CLOUDFLARE_HEADERS` está explicitamente configurado (sem bucket global compartilhado quando não há IP verificável) e falha fechado (`503`) se indisponível.
- Nenhum tenant ou perfil é criado antes de `email_confirmed_at` **e** da validação no banco de evidência íntegra dos aceites obrigatórios vigentes (Termos de Uso e Política de Privacidade em `private.legal_document_versions`), bloqueando cadastros diretos via Supabase Auth sem aceite ou com metadados adulterados, inclusive em fluxos de convite. Um trigger em `public.profiles` impede reatribuição de `id`, `organization_id` ou `role`, e falhas no `/auth/callback` encerram a sessão imediatamente (fail-closed).
- As versões vigentes dos documentos jurídicos ficam protegidas em `private.legal_document_versions` (sem acesso direto a `anon`, `authenticated` ou `service_role`); `public.record_legal_acceptance` rejeita versões inventadas, antigas ou adulteradas, e o histórico em `public.legal_acceptances` é protegido por trigger de imutabilidade (`legal_acceptances_immutable`).
- RLS filtra registros pela organização retornada pelo helper
  `private.current_org_id()`.
- A view `conversation_summaries` usa `security_invoker = true`.
- O cliente recebe somente a chave pública anon; service role nunca
  deve ser enviada ao navegador.
- As RPCs de notas/workflow são `SECURITY INVOKER` e usam grants restritos + RLS; a RPC de envio é `SECURITY DEFINER` com validação explícita de admin, conversa, conexão e cliente no tenant.
- A auditoria valida que a conversa pertence à organização do usuário e que a conexão WhatsApp associada também pertence ao mesmo tenant.

## Matriz de privilégios

| Recurso | anon | authenticated |
| --- | --- | --- |
| Ler tabelas/views públicas | Não | Sim, sujeito a RLS |
| Inserir/alterar/excluir conversas | Não | Não |
| Inserir/alterar/excluir mensagens | Não | Não |
| Criar/editar/excluir etiquetas e vínculos | Não | Sim, apenas na própria organização (RLS) |
| Criar/editar/excluir respostas rápidas | Não | Sim, apenas na própria organização (RLS) |
| Criar/editar/excluir notas do cliente | Não | Sim, via RLS e RPCs CRM invoker no próprio tenant |
| Alterar status/contagem de não lidas | Não | Sim, somente colunas concedidas e RLS; RPC de workflow invoker |
| Zerar não lidas | Não | Sim, via RPC `mark_conversation_read` |
| Alterar role ou organização do perfil | Não | Não |
| Alterar `profiles.full_name` | Não | Sim, somente o próprio perfil via RLS |
| Gravar auditoria | Não | Apenas via RPC `record_admin_access` |
| Autorizar envio de texto | Não | Apenas admin, via RPC `send_outbound_message`; não grava mensagem diretamente |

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

- `0016`–`0028`: ciclo de vida e inventário das conexões, etiquetas,
  respostas rápidas, histórico paginado, proteção contra reassociação de
  telefone, CRM, bucket privado de mídia, unicidade global de telefone,
  filtro de vendedores ativos e autorização de envio outbound por tenant.
  A `0028` exige que a conexão da conversa pertença à mesma organização e
  falha de forma indistinguível para conexões inexistentes/de outro tenant.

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
- `0025_whatsapp_media_storage.sql`: bucket privado e leitura de objetos condicionada à organização da conexão.
- `0028_scoped_outbound_send_authorization.sql`: autorização do envio de texto por admin, com validação do tenant da conversa, conexão e cliente antes de liberar o destino ao serviço.

## Registro histórico de verificação do projeto conectado

> Snapshot realizado em 1º de dezembro de 2026. Ele registra somente o estado observado naquela data e não comprova a aplicação posterior das migrations `0018`–`0028` nem substitui a confirmação no projeto de produção.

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
- Confirmar no projeto Supabase de destino o estado real das migrations `0001`–`0028`; o inventário histórico não substitui a consulta remota.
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
