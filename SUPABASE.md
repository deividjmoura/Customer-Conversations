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
| 27 | `0028_scoped_outbound_send_authorization.sql` | RPC `send_outbound_message`: autoriza envio apenas para admin e valida tenant da conversa, conexão WhatsApp e cliente/telefone antes de devolver `connection_id` e telefone ao servidor. |\n| 28 | `20261202210000_whatsapp_document_media.sql` | Estende o bucket privado e a RPC de mídia para documentos comuns (PDF, texto/CSV, RTF e Office), sem torná-lo público. |\n| 29 | `20261202220000_whatsapp_outbound_media_idempotency.sql` | Registra chaves idempotentes de envio outbound por conexão; solicitações ambíguas ficam pendentes para impedir duplicidade e inclui RPC para listar objetos órfãos do bucket privado. |

### Status das migrations (atualizado em 2026-12-02)

> Fontes de evidência: arquivos no repositório, suíte de contrato
> (`src/migrations-contract.test.ts`), corpo do PR #13 e
> `docs/railway-operations.md`. **Este repositório não tem acesso ao projeto
> Supabase de produção** — a aplicação em produção deve ser confirmada no
> SQL Editor/painel antes de qualquer deploy que dependa dela.

| Estado | Migrations | Evidência |
| --- | --- | --- |
| **No repositório** | `0001`–`0028` e duas migrations adicionais com timestamp (`20261202210000`, `20261202220000`) | `supabase/migrations/` |
| **Validadas em ambiente local/isolado (2026-12-02)** | GitHub Actions no commit da PR #48: TypeScript typecheck e Next build aprovados; Vitest 271/271; testes Baileys 131/131; PostgreSQL 16.16 aplicou `0001`–`0028` e auditoria RLS 38/38, incluindo conexão cross-tenant | CI da branch `fix/0028-tenant-scoped-send-ci`; não é evidência de produção |
| **Aplicadas em produção — evidência explícita** | `0016`–`0017` (corpo do PR #13: “Migrations 0016 e 0017 foram aplicadas em produção. São aditivas.”) | evidência documental, não re-verificada neste repositório |
| **Baseline anterior presumido em produção — aplicação individual não comprovada** | `0001`–`0015` | **presunção, não registro**: migrations são aplicadas em ordem e as `0016`/`0017` documentadas exigem schema anterior; o serviço de produção descrito no PR #13 (com a conexão principal preservada) depende funcionalmente desse schema. **Nenhuma execução individual foi registrada** — confirmar no SQL Editor/painel antes de qualquer deploy que dependa delas |
| **Pendentes de aplicação/confirmação em produção** | `0018`–`0028`, `20261202210000` e `20261202220000`. Não há evidência de aplicação dessas migrations em produção neste repositório; instruções de deploy e testes locais não comprovam execução remota | verificar cada migration no projeto Supabase correto e aplicar na ordem aprovada; `0026` falha se houver telefones globais duplicados; `0028` autoriza envio outbound e as duas migrations timestamped habilitam documentos e idempotência de anexos |


> As migrações `0016`–`0028` são **aditivas** (nenhuma apaga dados, credenciais
> ou mensagens) e necessárias para o pareamento de um segundo número, para as
> etiquetas/respostas rápidas, para a paginação do histórico e para o endureci-
> mento anti-reassociação. Aplique-as na ordem, antes de fazer deploy do app. A migration de idempotência também instala a RPC de varredura de objetos órfãos do bucket privado (objetos sem mensagem associada e com mais de uma hora).
> Atenção: a `0018` recria `list_baileys_connections` descartando a versão da
> `0016` de produção — mas a nova assinatura é um **superconjunto** que
> preserva `id` e `account_type`, então o serviço Baileys antigo (runtime em
> produção) continua restaurando as sessões, inclusive a principal, mesmo que
> reinicie depois das migrações. A ordem migrações→deploy continua sendo a
> recomendada, e a ordem inversa também é segura.

### Seed de demonstração

`0003_seed_demo.sql` contém conversas e clientes inteiramente fictícios.
Ela é **opcional** e deve ser usada apenas em um ambiente isolado de
demonstração. Não a aplique em uma base destinada a receber conversas
reais. O projeto Supabase conectado tem um usuário administrador e sua
organização, criados no teste de autenticação; não há clientes,
vendedores, conexões WhatsApp, conversas ou mensagens.

Para aplicar as migrations obrigatórias, use o SQL Editor e execute
os arquivos listados acima, um por vez, na ordem. Atenção: o comando
`supabase db push` aplica todos os arquivos da pasta de migrations,
inclusive a seed `0003`; não o use em um ambiente real sem antes
separar a seed do conjunto de migrations.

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
| `mark_conversation_read(conversation_id)` | `authenticated` (membro) | Zera o contador de não lidas, idempotente. |
| `list_conversation_messages(conversation_id, limit, before_sent_at, before_id)` | `authenticated` (membro) | Paginação por cursor estável dentro da organização. |
| `record_admin_access(...)` | `authenticated` | Auditoria de leitura e ações administrativas autorizadas. |
| `send_outbound_message(conversation_id)` | `authenticated` (somente admin da organização) | Valida conversa, conexão WhatsApp e cliente/telefone no mesmo tenant; devolve somente o escopo necessário ao backend. |

Nenhuma dessas RPCs pode ser executada pelo papel `anon`. O navegador não grava linhas diretamente em `messages`: o envio de texto é uma ação explícita de administrador, autorizada por `send_outbound_message` e encaminhada pelo backend ao serviço Baileys. As escritas diretas do cliente via RLS permanecem limitadas a etiquetas, vínculos, respostas rápidas e notas/workflow conforme grants e políticas específicas.

## 4. Autenticação

A autenticação por e-mail e senha já está integrada. Para criar o
primeiro administrador:

1. Abra **Authentication → Users → Add user** no Supabase.
2. Crie o usuário com e-mail e senha.
3. A trigger `on_auth_user_created` cria um perfil de administrador
   e uma organização própria para o novo usuário.

A migration `0002` original associava novos usuários à primeira
organização existente. A migration `0006` substitui esse
comportamento: cada cadastro recebe uma organização nova e exclusiva.
Não compartilhe usuários entre organizações sem implementar um fluxo
explícito de convites e associação.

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

Use a seed apenas em um banco descartável/isolado. Antes de executar
`0003_seed_demo.sql`, confirme que não há dados reais no banco:
ela remove e recria a organização `organizacao-demonstracao`.

Para remover exclusivamente os dados da seed:

```sql
delete from public.organizations
where slug = 'organizacao-demonstracao';
```

A exclusão em cascata remove os dados filhos daquela organização.
Nunca execute essa instrução sem confirmar o slug e o ambiente.

## 8. Conector WhatsApp Baileys

O serviço de conexão é independente do Next.js e está em `whatsapp-service/`. O Baileys usa RPCs privilegiadas para inventário/identidade de conexões, ingestão inbound e outbound, status e anexos de mídia (`service_role`). O painel web não recebe essa chave: o envio de texto e mídia começa em rotas autenticadas de administrador, que chamam `send_outbound_message` com o ID da conversa; somente `connection_id` e telefone validados são encaminhados ao Baileys pelo backend com token privado. O envio de mídia usa uma chave idempotente por conexão, validada no serviço e persistida nas RPCs `claim_whatsapp_outbound_media_request` e `complete_whatsapp_outbound_media_request`. `SUPABASE_SERVICE_ROLE_KEY` existe apenas nas variáveis privadas do Railway.

Antes de iniciar o serviço, confirme que o conjunto de migrations exigido pelo release está aplicado; a tabela de status acima é a fonte de verdade documental, mas não substitui a verificação no projeto Supabase de destino. Configure o volume persistente e as variáveis privadas do Railway. O painel Conexões administra os números; não insira credenciais ou chaves privilegiadas no navegador. O serviço recebe mensagens e eventos de histórico disponíveis, persiste mensagens inbound/outbound, baixa mídias compatíveis para o bucket privado `whatsapp-media` (limite de 25 MiB) e envia texto, imagens, documentos e áudio apenas quando solicitado por administrador no painel. Áudio WebM gravado no navegador é convertido para Ogg/Opus no serviço; o container Railway instala FFmpeg para essa conversão. Não há resposta automática/bot. Grupos, status, broadcasts e JIDs LID isolados permanecem fora do escopo. Veja `whatsapp-service/README.md` e `whatsapp-service/docs/multi-session-rollout.md`.

## 9. Testar a aplicação

1. Configure as variáveis Supabase localmente.
2. Crie um usuário pelo painel Auth.
3. Rode `npm run dev`.
4. Acesse `/login` e autentique-se.
5. Após importar dados reais por um conector confiável, valide a lista,
   pesquisa, filtros, histórico e painel do cliente.
6. Verifique os eventos em `admin_conversation_access`.

O código de integração WhatsApp está implementado no serviço Baileys: ingestão de mensagens, histórico disponível, envio explícito de texto por administrador e processamento de mídia compatível. A ativação operacional depende de migrations confirmadas, variáveis privadas, volume persistente e pareamento real; isso não é comprovado por testes automatizados.
