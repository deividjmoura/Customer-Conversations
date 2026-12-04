# Configuração do Supabase

Guia de configuração do projeto Supabase, migrations, autenticação,
proteção dos dados (RLS e privilégios SQL) e validação da conexão.

## 1. Projeto

O projeto dedicado Customer Conversations usa PostgreSQL no Supabase.
Mantenha-o separado de qualquer outro produto ou aplicação.

Em **Project Settings → API**, use somente:
- **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
- **anon public key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`

A chave `service_role` não é necessária no frontend e nunca deve receber o prefixo `NEXT_PUBLIC_` nem ser colocada no navegador. O serviço Baileys independente a utiliza somente nas variáveis privadas da Railway para chamar RPCs restritas.

## 2. Conectar o Next.js

```bash
cp .env.example .env.local
npm run dev
```

Preencha `.env.local` com URL e anon key do projeto dedicado.
Reinicie o servidor após alterar as variáveis.

## 3. Migrations

As migrations obrigatórias devem ser aplicadas na ordem:

| Ordem | Arquivo | Objetivo |
| --- | --- | --- |
| 1 | `0001_init_schema.sql` | Tabelas, enums, índices e view `conversation_summaries`. |
| 2 | `0002_rls_policies.sql` | RLS, funções de sessão e trigger de novo usuário. |
| 3 | `0004_audit_log.sql` | Função de auditoria. |
| 4 | `0005_realtime.sql` | Publicação Realtime e índice. |
| 5 | `0006_security_hardening_readonly.sql` | Isolamento de tenant e leitura de mensagens. |
| 6 | `0007_profile_least_privilege.sql` | Atualização apenas do nome de exibição do próprio perfil. |
| 7 | `0008_readonly_client_privileges.sql` | Privilégios mínimos para clientes anônimos e autenticados. |
| 8 | `0009_private_rls_helpers_readonly.sql` | Helper de tenant em schema interno e remoção de políticas de escrita antigas. |
| 9 | `0010_index_remaining_foreign_keys.sql` | Índices para chaves estrangeiras e filtros por organização. |
| 10 | `0011_baileys_ingestion.sql` | RPCs restritas ao serviço Baileys, idempotência e criação segura de mensagens/conversas. |
| 11 | `0012_register_whatsapp_connection.sql` | RPC administrativa de cadastro de conexão (organização/administrador vindos de `auth.uid()`). |
| 12 | `0013_reuse_whatsapp_connection_phone.sql` | Reutilização do registro de conexão existente ao trocar o número. |
| 13 | `0014_fix_baileys_message_type_enum_cast.sql` | Reparo idempotente do cast de enum na RPC de ingestão. |
| 14 | `0015_persist_outbound_messages.sql` | Ingestão de mensagens enviadas pela própria conta. |
| 15 | `0016_list_baileys_connections.sql` | RPC de serviço para listar conexões (produção multi-contas). |
| 16 | `0017_whatsapp_connection_realtime.sql` | Publicação Realtime de `whatsapp_connections` (status por conta no painel). |
| 17 | `0018_connection_lifecycle.sql` | `auto_connect`, desconexão individual, reconexão, `ensure_whatsapp_connection` (reuso por telefone; rejeita `p_account_type NULL`), listagem de conexões para o serviço e leitura de conversa. A nova `list_baileys_connections` é um **superconjunto**: devolve `connection_id`/`auto_connect` (runtime novo) **e** preserva `id`/`account_type` (runtime antigo em produção) — restauração continua funcionando em qualquer ordem de deploy. |
| 18 | `0019_conversation_tags.sql` | Etiquetas e vínculos conversa↔etiqueta com RLS por organização. |
| 19 | `0020_quick_replies.sql` | Respostas rápidas por organização com RLS. |
| 20 | `0021_message_history_and_pagination.sql` | `messages.source`, índice de paginação, ingestão v2 (histórico não gera não lidas) e paginação por cursor. |
| 21 | `0022_prevent_whatsapp_connection_phone_reassignment.sql` | Endurece `register_whatsapp_connection`: impede reassociação de telefone, valida `p_account_type` (incluindo NULL) e rejeita telefone/ID de outra conexão. |
| 22 | `0023_crm_notes_workflow_and_safe_connection_delete.sql` | Notas do cliente, workflow de status das conversas e exclusão segura de conexão via RPC confiável do serviço Baileys. |
| 23 | `0024_crm_rpc_invoker_rls.sql` | Converte as RPCs client-callable do CRM para `SECURITY INVOKER` com políticas RLS por organização e grants colunares. |
| 24 | `0025_whatsapp_media_storage.sql` | Bucket privado `whatsapp-media` e anexação de mídia às mensagens (RPC restrita ao serviço). |
| 25 | `0026_global_whatsapp_phone_uniqueness.sql` | Índice único **global** de `phone_number` — fecha corridas de registro concorrente; falha fechada (23505) se existirem duplicados, sem apagar/reassociar nada. |
| 26 | `0027_restore_active_seller_connections.sql` | Restaura o filtro `s.active = true` em `list_baileys_connections` (inventário de restauração apenas de vendedores ativos), preservando o superconjunto de colunas da 0018. |
| 27 | `0028_scoped_outbound_send_authorization.sql` | RPC `send_outbound_message`: autoriza envio apenas para admin e valida tenant da conversa, conexão WhatsApp e cliente/telefone antes de devolver `connection_id` e telefone ao servidor. |
| 28 | `0029_whatsapp_contact_name_sync.sql` | Sincroniza nomes de contatos recebidos pelo Baileys, com isolamento por conexão e organização. |
| 29 | `0030_customer_profile_names_and_avatars.sql` | Sincroniza nome verificado e URL de foto de perfil do WhatsApp; RPC restrita a `service_role`. |
| 30 | `0031_whatsapp_group_broadcast_chats.sql` | Identidade de chat (`chat_jid`, `chat_type`, `chat_name`, `sender_jid`) para conversas individuais, grupos e listas de transmissão; `ingest_baileys_message_v3` e `attach_baileys_message_media_v2`. |
| 31 | `0032_whatsapp_document_and_outbound_media.sql` | Suporte a documentos no bucket privado `whatsapp-media`, atualização de `attach_baileys_message_media` (v1 e v2), idempotência durável de mídia outbound (`whatsapp_outbound_media_requests`) e listagem de objetos órfãos. |
| 32 | `0033_message_forwarding.sql` | Metadados de encaminhamento (`is_forwarded`, `forwarded_from_message_id`), atualização de `list_conversation_messages`, idempotência de texto outbound (`whatsapp_outbound_text_requests`), `mark_baileys_message_forwarded` (`service_role`) e `authorize_message_forward` (`authenticated` admin da organização). |
| 33 | `0034_ingestion_validation_diagnostics.sql` | Diagnósticos de validação na ingestão Baileys. |
| 34 | `0037_outbound_target_authorization.sql` | Endurecimento da autorização de alvo de envio outbound. |
| 35 | `0038_connection_scoped_inbox.sql` | Caixa de entrada e arquivamento (`archived_at`) por conexão WhatsApp e proveniência explícita `origin_connection_id`. |
| 36 | `0039_whatsapp_connection_purge.sql` | Exclusão definitiva e coordenada de conexão WhatsApp com escopo estrito por `connection_id`, proteção da conexão principal, preflight administrativo e auditoria sem dados pessoais (`whatsapp_connection_purges`). |
| 37a | `0040_email_auth_provisioning_and_consents.sql` | Provisionamento de organização somente após `email_confirmed_at` (`owner_user_id` + `admin`), imutabilidade de identidade em `profiles`, convites por tenant com hash `SHA-256` (`organization_invitations`), trilha auditável e imutável de aceites legais (`legal_acceptances`) com catálogo de versões vigentes (`private.legal_document_versions`), aceite jurídico obrigatório validado no banco antes do provisionamento e rate limit atômico (`private.auth_rate_limits`, RPC somente `service_role`). |
| 37b | `0040_backfill_legacy_message_origin.sql` | Backfill conservador de origem de mensagens históricas; só atribui quando a evidência é inequívoca, preservando registros sem origem comprovável. |
| 38 | `0041_organization_account_deletion.sql` | Exclusão integral somente pelo proprietário (`organizations.owner_user_id`): prévia e confirmação pelo slug, job retomável, bloqueio serializado de novas escritas, proteção contra referências cross-tenant, purga de todas as sessões/arquivos/conexões (inclusive principal neste fluxo), remoção em cascata dos dados e exclusão dos usuários Auth; RPCs privadas para o serviço Baileys. |
| 39 | `0042_organization_deletion_legal_acceptance_fk.sql` | Ajusta a FK dos aceites legais para não bloquear a purga integral da organização; preserva o comportamento de exclusão individual de conexão. |
| 40 | `0043_whatsapp_connection_display_name.sql` | Adiciona rótulo visual opcional à conexão e RPC `rename_whatsapp_connection` restrita ao admin da mesma organização; não altera o UUID nem os critérios de ownership. |

**Nota de segurança da RPC 0043:** `rename_whatsapp_connection` é `SECURITY DEFINER` e precisa ser executável por `authenticated` para o admin renomear a própria conexão pela API. Por isso, o Supabase Advisor pode sinalizá-la como função privilegiada exposta. A exposição é intencional e limitada: execução revogada de `PUBLIC` e `anon`, validação de `auth.uid()`, papel `admin`, organização da conexão, UUID exato, estado de exclusão e alteração exclusiva de `display_name`; `search_path` é vazio e as referências estão qualificadas por schema. Não conceder execução a `anon` nem ampliar a operação sem nova auditoria. Após a aplicação, o Advisor reportou 17 funções desta categoria (16 preexistentes + esta RPC) e o aviso separado de proteção contra senhas vazadas desativada; a RPC nova é o único acréscimo identificado e permanece documentada como privilégio intencional.


### Status das migrations (verificado em 2026-12-04)

A verificação foi feita diretamente no histórico remoto do Supabase de produção e por consultas somente de leitura ao catálogo PostgreSQL.

| Estado | Migrations | Evidência |
| --- | --- | --- |
| **Aplicadas em produção** | 0001, 0002, 0004–0034 e 0037–0043 | O histórico remoto contém ambas as migrations locais `0040` como versões timestampadas distintas, além de 0041, 0042 e `20261204125357 / whatsapp_connection_display_name` (0043). |
| **Aplicada em produção** | `0043_whatsapp_connection_display_name.sql` | Aplicada em 2026-12-04 como versão remota `20261204125357`; consulta somente de leitura confirmou coluna `display_name`, RPC `rename_whatsapp_connection(uuid,text)` e execução negada a `anon`. |
| **Ausentes no histórico remoto atual** | 0035 e 0036 | Não existem como versões remotas no inventário consultado; não criar migrations retroativas nem preencher lacunas renumerando arquivos existentes. |
| **Não aplicada em produção** | `supabase/seed/demo.sql` | Seed fictícia, separada da pasta de migrations. Nunca executar em produção. |
| **Registro histórico adicional no Supabase** | `baileys_service_role_authorization` | Entrada remota adicional; os REVOKE/GRANT atuais das RPCs Baileys estão representados na migration 0011. Não reaplicar como alteração separada. |

**Atenção à duplicidade 0040:** o histórico remoto confirma `20261204000141 / email_auth_provisioning_and_consents` e `20261204001625 / backfill_legacy_message_origin`, nesta ordem. Os dois arquivos locais mantêm o prefixo 0040; não renumerar, sobrescrever, apagar ou aplicar por ordem alfabética. A migration 0043 sucedeu a 0042 e foi aplicada em produção em 2026-12-04; a versão remota correspondente é `20261204125357`.

**Ordem de execução automatizada:** `supabase/migrations.order` é o manifesto explícito usado pelo `scripts/test-db.mjs` e pelo CI. Ele registra as duas migrations `0040` na ordem timestampada remota (email/auth antes do backfill) e falha se houver arquivo SQL ausente ou não listado. Não voltar a ordenar migrations apenas pelo nome do arquivo.

**Fluxo obrigatório sem custo adicional:** validar novas migrations primeiro em PostgreSQL 17 descartável (Docker local e/ou GitHub Actions), incluindo ordem, aplicação desde base limpa, SQL/RLS, grants e isolamento multi-tenant. Confirmar o histórico remoto de produção por leitura somente antes de qualquer aplicação. Após CI aprovado, revisão e merge, aplicar pelo procedimento existente no projeto Supabase atual. Para a migration 0043, a recuperação é não destrutiva: se o deploy do app precisar ser revertido, manter a coluna e a função aditivas no banco; não executar DROP nem tentar reverter dados. Se um backup pontual não estiver incluído nos recursos atuais, não contratar plano nem infraestrutura adicional. Não criar staging hospedado, não usar `supabase db push` nem automatizar reconciliação de versões enquanto o histórico timestampado e os arquivos locais não estiverem alinhados. Nunca executar teste destrutivo em produção.

A migration 0030_customer_profile_names_and_avatars.sql já foi aplicada em produção. Foi confirmado que a função sync_baileys_customer_profile(uuid,text,text,text) existe e que apenas service_role pode executá-la; anon e authenticated não têm permissão. A mark_conversation_read(uuid) também está presente no banco.

A auditoria automatizada de PostgreSQL no GitHub Actions aplica as migrations em um banco descartável e executa os testes multi-tenant/RLS. Ela valida o conteúdo local, mas não substitui a consulta ao histórico remoto.

### Serviço Baileys: RPCs e permissões

| RPC | Papel autorizado | Função |
| --- | --- | --- |
| `get_baileys_connection_identity(connection_id)` | `service_role` | Telefone cadastrado, usado na verificação de identidade da sessão. |
| `ingest_baileys_message_v2(...)` | `service_role` | Ingestão idempotente; incrementa `unread_count` apenas para mensagem `live` + `inbound`. |
| `set_baileys_connection_status(connection_id, status)` | `service_role` | Transições de estado da conexão. |
| `list_baileys_connections()` | `service_role` | Lista `id`, telefone, `auto_connect` e status para decidir o que restaurar no boot. |
| `ensure_whatsapp_connection(phone, account_type)` | `authenticated` (admin da organização) | Reutiliza a conexão do telefone ou cria uma nova; nunca reescreve o número de outra conexão. |
| `disconnect_whatsapp_connection(connection_id)` | `authenticated` (admin) | `auto_connect = false`, status `disconnected`; não apaga nada. |
| `enable_whatsapp_connection(connection_id)` | `authenticated` (admin) | `auto_connect = true`, status `pending` quando aplicável. |
| `rename_whatsapp_connection(connection_id, display_name)` | `authenticated` (admin da mesma organização) | Atualiza apenas o rótulo visual opcional; revalida tenant, papel, UUID e bloqueia conexões em exclusão. |
| `mark_conversation_read(conversation_id)` | `authenticated` (membro) | Zera o contador de não lidas, idempotente. |
| `list_conversation_messages(conversation_id, limit, before_sent_at, before_id)` | `authenticated` (membro) | Paginação por cursor estável dentro da organização. |
| `record_admin_access(...)` | `authenticated` | Auditoria de leitura e ações administrativas autorizadas. |
| `send_outbound_message(conversation_id)` | `authenticated` (somente admin da organização) | Valida conversa individual (`direct`), conexão WhatsApp e cliente/telefone no mesmo tenant; devolve somente o escopo necessário ao backend. |
| `authorize_message_forward(source_conversation_id, source_message_id, target_conversation_id)` | `authenticated` (somente admin da organização) | Valida que mensagem/conversa de origem e conversa de destino pertencem à mesma organização, exige conversa de destino `direct` com conexão `connected` e mídia `ready` com prefixo `whatsapp-media` compatível. |
| `claim_whatsapp_outbound_media_request` / `complete_...` / `release_...` / `list_orphaned_whatsapp_media` | `service_role` | Idempotência durável de envio de arquivos/áudio e inventário de objetos órfãos no Storage privado. |
| `claim_whatsapp_outbound_text_request` / `complete_...` / `release_...` / `mark_baileys_message_forwarded` | `service_role` | Idempotência durável de texto outbound e gravação de metadados de encaminhamento sem referência cross-tenant. |
| `provision_authenticated_account(full_name, organization_name, invite_token)` | `authenticated` | Provisionamento transacional e idempotente após confirmação de e-mail (`email_confirmed_at`) ou ingresso por convite válido. |
| `create_organization_invitation(email, role)` / `revoke_organization_invitation(invitation_id)` | `authenticated` (somente admin da organização) | Emite ou revoga convites de membros da própria organização, persistindo apenas o hash `SHA-256` do token. |
| `record_legal_acceptance(document_type, document_version, acceptance_scope, whatsapp_connection_id, metadata)` | `authenticated` (admin quando `whatsapp_connection_consent`) | Registra aceites explícitos de Termos, Privacidade e Conexão WhatsApp em trilha somente leitura para o cliente. |
| `get_organization_deletion_preflight(organization_id)` | `authenticated` (proprietário da organização) | Prévia de membros, números, conversas, mensagens, arquivos e referências cross-tenant. |
| `request_organization_deletion(requested_by, expected_slug)` | `service_role` | Marca a organização e todas as conexões em exclusão numa única transação; valida o proprietário e o slug digitado. |
| `list_whatsapp_connections_pending_deletion()` | `service_role` | Impede o Baileys de restaurar conexões que já estão em processo de exclusão após reinicialização. |
| `protect_whatsapp_primary_connection(connection_id)` / `purge_whatsapp_connection_data(connection_id, expected_phone)` | `service_role` | Mantém a proteção individual da conexão principal e só permite removê-la no fluxo integral autorizado da organização. |

Nenhuma dessas RPCs pode ser executada pelo papel `anon`. O navegador não grava linhas diretamente em `messages`: o envio de texto é uma ação explícita de administrador, autorizada por `send_outbound_message` e encaminhada pelo backend ao serviço Baileys. As escritas diretas do cliente via RLS permanecem limitadas a etiquetas, vínculos, respostas rápidas e notas/workflow conforme grants e políticas específicas.

## 4. Autenticação exclusivamente por e-mail

O cadastro (`/cadastro`) e o login (`/login`) funcionam **exclusivamente por e-mail via link mágico (*Magic Link*)** no Supabase Auth, sem senhas, sem login social e sem SMS:

1. O usuário informa o e-mail em `/cadastro` (com aceite explícito dos Termos de Uso e ciência da Política de Privacidade) ou em `/login`.
2. A rota server-side `POST /api/auth/magic-link` aplica proteção `Same-Origin`, validação de formato e *rate limit* por e-mail (e por IP somente quando há proxy confiável explícito em `TRUSTED_PROXY_DEPTH` / `TRUST_CLOUDFLARE_HEADERS`) e dispara `supabase.auth.signInWithOtp` sem expor enumeração de contas. A RPC `public.consume_auth_rate_limit` é executável **somente** por `service_role` (revogada de `public`, `anon` e `authenticated`) e é chamada exclusivamente pelo cliente administrativo server-side; sem `SUPABASE_SERVICE_ROLE_KEY` a rota responde `503`.
3. **Nenhuma organização (`organizations`) nem perfil (`profiles`) é criado antes da confirmação do e-mail (`email_confirmed_at`) e sem evidência válida dos aceites obrigatórios**: tanto a trigger `on_auth_user_created` quanto a RPC `provision_authenticated_account` exigem `email_confirmed_at` preenchido e metadados `accepted_terms = true`, `accepted_privacy = true`, `legal_terms_version` / `legal_privacy_version` iguais às versões vigentes em `private.legal_document_versions` e `legal_accepted_at` válido. Cadastros diretos pelo Supabase Auth (chave pública) sem aceite, com metadados adulterados ou via convite sem aceite não são provisionados e não deixam linhas parciais.

As versões oficiais vigentes de `terms_of_use`, `privacy_policy` e `whatsapp_connection_consent` (atualmente `0.2-draft`) ficam em `private.legal_document_versions`, sem acesso para `anon`, `authenticated` ou `service_role`. `public.record_legal_acceptance` rejeita versões inexistentes, antigas ou adulteradas (`22023`), e o trigger `legal_acceptances_immutable` preserva o histórico (permitindo apenas anular `whatsapp_connection_id` durante a purga da `0039`). Publicar nova versão exige migration que marque a anterior como inativa.
4. Na confirmação do link mágico em `/auth/callback`, o primeiro usuário recebe uma organização exclusiva (`owner_user_id = auth.uid()` e `role = 'admin'`), ou ingressa na organização convidada quando porta um convite válido (`organization_invitations`).

Consulte [docs/auth-email-and-smtp.md](./docs/auth-email-and-smtp.md) para aplicar os templates de `supabase/templates/` e revisar o checklist de configuração de SMTP personalizado e domínio autenticado.

### URLs de autenticação

Em **Authentication → URL Configuration**:
- Configure a Site URL com o domínio canônico do ambiente.
- Adicione os callbacks locais e de Preview/produção à lista de
  Redirect URLs permitidas.
- Não use curingas amplos em produção se não forem necessários.

O callback está em `src/app/auth/callback/route.ts` e valida o
destino pós-login para aceitar somente caminhos da mesma origem.

## 5. Modelo de segurança

- RLS e políticas por organização protegem as tabelas públicas com dados de tenant; o bucket `whatsapp-media` é privado e tem política de leitura escopada.
- A view `conversation_summaries` usa `security_invoker = true`, portanto respeita os privilégios e políticas das tabelas base.
- O helper `current_org_id()` fica no schema interno `private`.
- Clientes anônimos não recebem privilégios de leitura/escrita nas tabelas e RPCs operacionais.
- Clientes autenticados não podem gravar diretamente mensagens, clientes, vendedores ou conexões. As mutações de workflow limitam-se a `status`, `unread_count` e `updated_at`, com RLS da organização.
- Etiquetas, vínculos e respostas rápidas permitem CRUD com políticas RLS da própria organização.
- Notas do cliente permitem SELECT/INSERT/UPDATE/DELETE com grants colunares e RLS; as RPCs CRM são `SECURITY INVOKER`.
- `profiles.full_name` é a única coluna editável em `profiles`; `role` e `organization_id` não podem ser alteradas pelo cliente.
- Envio de texto não grava mensagem pelo navegador: a RPC `send_outbound_message` exige admin e confirma que conversa, conexão e cliente pertencem ao mesmo tenant antes de liberar o destino ao backend.
- A gravação de auditoria ocorre pela função `record_admin_access`, que valida a organização da conversa.
- Privilégios padrão foram ajustados para que novos objetos não recebam permissões de escrita amplas para clientes.

Consulte [SECURITY.md](./SECURITY.md) para a matriz de permissões e
as verificações executadas.

## 6. Validar RLS e privilégios

As verificações devem confirmar que:
- `anon` não pode ler nem inserir conversas, nem executar RPCs operacionais;
- `authenticated` pode ler dados do próprio tenant;
- `authenticated` não pode inserir/alterar conversas ou mensagens diretamente; a única atualização de workflow é limitada às colunas concedidas e à organização do usuário;
- tags, vínculos, respostas rápidas e notas permitem somente as operações explicitamente concedidas e limitadas por RLS;
- RPCs CRM usam `SECURITY INVOKER`; envio outbound exige admin e valida conversa, conexão e cliente no mesmo tenant;
- `profiles.full_name` pode ser atualizado, mas `profiles.role` e `profiles.organization_id` não;
- um usuário só enxerga ou altera registros da própria organização.

Exemplo de inspeção de privilégios:

```sql
select
  has_table_privilege('anon', 'public.conversations', 'select') as anon_can_read,
  has_table_privilege('authenticated', 'public.conversations', 'select') as user_can_read,
  has_table_privilege('authenticated', 'public.conversations', 'insert') as user_can_insert,
  has_column_privilege('authenticated', 'public.profiles', 'full_name', 'update') as user_can_edit_name,
  has_column_privilege('authenticated', 'public.profiles', 'role', 'update') as user_can_edit_role;
```

O resultado esperado é `false, true, false, true, false` para essas cinco verificações básicas. Elas não substituem os testes específicos de grants de workflow, CRM, tags, respostas rápidas e RPCs; esses cenários são exercitados pela auditoria automatizada em `supabase/rls-audit/`.

### Teste transacional de isolamento

O teste abaixo simula a identidade de um usuário autenticado, cria uma
organização temporária em outra transação, verifica que ela não aparece
para esse usuário e reverte tudo ao final. Execute somente em um banco
de teste e substitua os UUIDs pelos valores correspondentes:

```sql
begin;
insert into public.organizations (name, slug)
values ('__rls_probe__', '__rls-probe__');
set local role authenticated;
select set_config('request.jwt.claim.sub', '<auth-user-uuid>', true);
select count(*) from public.organizations; -- esperado: 1
reset role;
rollback;
```

## 7. Dados de demonstração

Os dados fictícios estão em supabase/seed/demo.sql. A seed não está na pasta de migrations e não é aplicada no deploy normal. Execute somente em um projeto Supabase descartável.

Para remover dados de demonstração de um ambiente isolado:

```sql
delete from public.organizations
where slug = 'organizacao-demonstracao';
```

A exclusão em cascata remove apenas os dados filhos daquela organização. Nunca execute essa instrução em produção sem confirmar o slug e o projeto.

## 8. Conector WhatsApp Baileys

O serviço de conexão é independente do Next.js e está em `whatsapp-service/`. O Baileys usa RPCs privilegiadas para inventário/identidade de conexões, ingestão inbound e outbound, status e anexos de mídia (`service_role`). O painel web não recebe essa chave: o envio de texto começa numa rota autenticada de administrador, que chama `send_outbound_message` com o ID da conversa; somente `connection_id` e telefone validados são encaminhados ao Baileys pelo backend com token privado. `SUPABASE_SERVICE_ROLE_KEY` existe apenas nas variáveis privadas do Railway.

Antes de iniciar o serviço, confirme que o conjunto de migrations exigido pelo release está aplicado; a tabela de status acima é a fonte de verdade documental, mas não substitui a verificação no projeto Supabase de destino. Configure o volume persistente e as variáveis privadas do Railway. O painel Conexões administra os números; não insira credenciais ou chaves privilegiadas no navegador. O serviço recebe mensagens e eventos de histórico disponíveis, persiste mensagens inbound/outbound, baixa mídias compatíveis para o bucket privado `whatsapp-media` (limite de 25 MiB) e envia texto apenas quando solicitado por administrador no painel. Não há resposta automática/bot. Grupos, status, broadcasts e JIDs LID isolados permanecem fora do escopo. Veja `whatsapp-service/README.md` e `whatsapp-service/docs/multi-session-rollout.md`.

## 9. Testar a aplicação

1. Configure as variáveis Supabase localmente.
2. Crie um usuário pelo painel Auth.
3. Rode `npm run dev`.
4. Acesse `/login` e autentique-se.
5. Após importar dados reais por um conector confiável, valide a lista,
   pesquisa, filtros, histórico e painel do cliente.
6. Verifique os eventos em `admin_conversation_access`.

O código de integração WhatsApp está implementado no serviço Baileys: ingestão de mensagens, histórico disponível, envio explícito de texto por administrador e processamento de mídia compatível. A ativação operacional depende de migrations confirmadas, variáveis privadas, volume persistente e pareamento real; isso não é comprovado por testes automatizados.


## Grupos e listas de transmissão do WhatsApp (migration 0031)

A migration 0031_whatsapp_group_broadcast_chats.sql separa a identidade da conversa (chat_jid, chat_type, chat_name) do cadastro de clientes individuais. Conversas group e broadcast não criam clientes nem telefones artificiais. O remetente do grupo é guardado por mensagem (sender_jid, sender_name).

- Aplique a migration 0031 no Supabase de produção antes de publicar o serviço Baileys que chama ingest_baileys_message_v3.
- A migration mantém a view conversation_summaries com security_invoker = true, o isolamento existente por organização e RPCs de ingestão/mídia restritas a service_role.
- O runtime classifica @g.us como grupo, JIDs @broadcast como transmissão e ignora status@broadcast.
- O envio pelo painel continua limitado a conversas individuais; grupos/transmissões ficam em modo somente leitura até existir fluxo de envio seguro para esses destinos.
- O pipeline de anexos identifica a conversa por JID ao associar mídia, evitando colisões de IDs entre chats.
- A migration backfill apenas a identidade das conversas individuais existentes; não apaga mensagens, clientes, conexões ou sessões WhatsApp.

Não use supabase db push sem reconciliar o histórico remoto de migrations. Siga o procedimento manual de aplicação já adotado no projeto e confirme a versão 0031 em supabase_migrations.schema_migrations após a execução.
