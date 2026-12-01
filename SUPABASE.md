# Configuração do Supabase

Guia de configuração do projeto Supabase, migrations, autenticação,
proteção dos dados (RLS e privilégios SQL) e validação da conexão.

## 1. Projeto

O projeto dedicado Customer Conversations usa PostgreSQL no Supabase.
Mantenha-o separado de qualquer outro produto ou aplicação.

Em **Project Settings → API**, use somente:
- **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
- **anon public key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`

A chave `service_role` não é necessária no frontend e nunca deve receber o prefixo `NEXT_PUBLIC_` nem ser colocada no navegador ou na Vercel. O serviço Baileys independente a utiliza somente nas variáveis privadas da Railway para chamar RPCs restritas.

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

- RLS está habilitado nas oito tabelas públicas.
- A view `conversation_summaries` usa `security_invoker = true`,
  portanto respeita os privilégios e políticas das tabelas base.
- Todas as políticas de leitura limitam os registros à organização
  associada ao usuário autenticado.
- O helper `current_org_id()` fica no schema interno `private`.
- As políticas antigas de escrita administrativa foram removidas:
  este produto não permite mutações diretas de conversas, clientes,
  vendedores, conexões ou mensagens pelo cliente.
- Clientes anônimos não têm privilégios nas tabelas/views públicas.
- Clientes autenticados têm leitura apenas nas tabelas/views públicas.
- A única atualização direta permitida é a coluna `profiles.full_name`;
  a política também exige que o perfil seja do próprio usuário e da
  organização atual.
- A gravação de auditoria ocorre pela função
  `record_admin_access`, executada com privilégios controlados e
  validando a organização da conversa.
- Privilégios padrão também foram ajustados para que novos objetos
  criados pelo papel de migração não recebam permissões de escrita
  para clientes.

Consulte [SECURITY.md](./SECURITY.md) para a matriz de permissões e
as verificações executadas.

## 6. Validar RLS e privilégios

As verificações devem confirmar que:
- `anon` não pode ler nem inserir conversas;
- `authenticated` pode ler conversas;
- `authenticated` não pode inserir nem atualizar conversas;
- `authenticated` pode atualizar `profiles.full_name`, mas não
  `profiles.role` nem `profiles.organization_id`;
- um usuário só enxerga registros da própria organização.

Exemplo de inspeção de privilégios:

```sql
select
  has_table_privilege('anon', 'public.conversations', 'select') as anon_can_read,
  has_table_privilege('authenticated', 'public.conversations', 'select') as user_can_read,
  has_table_privilege('authenticated', 'public.conversations', 'insert') as user_can_insert,
  has_column_privilege('authenticated', 'public.profiles', 'full_name', 'update') as user_can_edit_name,
  has_column_privilege('authenticated', 'public.profiles', 'role', 'update') as user_can_edit_role;
```

O resultado esperado é `false, true, false, true, false`.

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

O serviço de conexão é independente do Next.js e está em `whatsapp-service/`. Ele usa uma sessão vinculada via Baileys e chama exclusivamente as RPCs `ingest_baileys_message` e `set_baileys_connection_status`. A chave `SUPABASE_SERVICE_ROLE_KEY` deve existir somente nas variáveis privadas do serviço Railway. Nunca a configure na Vercel ou em variáveis `NEXT_PUBLIC_*`.

Antes de iniciar o serviço, aplique a migration `0011_baileys_ingestion.sql`, crie uma linha válida em `whatsapp_connections` vinculada a um vendedor da mesma organização e configure o volume persistente `/app/data`. O cadastro de vendedor/conexão ainda não tem tela administrativa; faça essa preparação por operação administrativa controlada, nunca com credenciais privilegiadas no navegador. Configure `WHATSAPP_CONNECT_ENABLED=true` somente quando migration, conexão, variáveis e volume estiverem prontos. O conector captura mensagens diretas recebidas e enviadas pela conta vinculada, sem envio ou resposta automática. Grupos, histórico, status, broadcasts, JIDs LID e mídias binárias ficam fora do escopo. Veja `whatsapp-service/README.md` para pareamento e configuração da Railway.

## 9. Testar a aplicação

1. Configure as variáveis Supabase localmente.
2. Crie um usuário pelo painel Auth.
3. Rode `npm run dev`.
4. Acesse `/login` e autentique-se.
5. Após importar dados reais por um conector confiável, valide a lista,
   pesquisa, filtros, histórico e painel do cliente.
6. Verifique os eventos em `admin_conversation_access`.

A integração real com WhatsApp ainda não está implementada. A
aplicação não recebe nem envia mensagens neste estágio.
