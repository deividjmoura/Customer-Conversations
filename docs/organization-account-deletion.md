# Exclusão integral de organização e contas

**Status:** PR #113 mergeada na main em 2026-12-04; migration 0041 aplicada e verificada no Supabase de produção; serviços `customer-conversations-web` e `whatsapp-baileys` publicados com `SUCCESS` no Railway. Nenhuma exclusão foi iniciada durante a implantação.

## Escopo

A ação **Excluir organização e todas as contas** fica em Configurações → Conta e perfil e exige sessão administrativa do proprietário registrado em `organizations.owner_user_id`. Outros administradores e membros não podem iniciar a exclusão.

A exclusão é integral e irreversível. Remove:

- A organização e todos os perfis/membros vinculados.
- Todos os números WhatsApp, inclusive a conexão principal protegida no fluxo de exclusão individual.
- Sessões Baileys, credenciais locais, marcadores e diretórios de autenticação.
- Journals de ingestão e receipts atribuíveis às conexões da organização.
- Conversas, mensagens, mídias e objetos do bucket privado `whatsapp-media`.
- Clientes, vendedores, etiquetas, notas, respostas rápidas, convites, consentimentos e demais dados com FK em cascata para a organização.
- Todos os usuários correspondentes no Supabase Auth.

A migration 0041 consulta o esquema de produção: as tabelas relacionais pertencentes à organização usam `ON DELETE CASCADE`; referências de mensagens que impedem apagar conexões são limpas antes da exclusão. O bucket privado identificado em produção é `whatsapp-media`, com objetos sob o prefixo UUID da conexão.

## Confirmação e autorização

1. A tela mostra uma prévia de membros, números, conversas, mensagens e arquivos.
2. O administrador digita exatamente o slug da organização e marca uma confirmação explícita.
3. A rota valida mesma origem, sessão, papel de administrador e confirmação.
4. A RPC `request_organization_deletion` é exclusiva de `service_role` e revalida o solicitante, a organização e o slug.
5. O banco marca a organização e todas as conexões como em exclusão na mesma transação. A conexão principal só deixa de ser protegida dentro deste fluxo integral; a proteção individual permanece intacta.
6. O serviço Baileys encerra cada sessão e remove os dados locais/Storage de cada conexão. A conexão principal é processada por último porque utiliza a raiz legada do volume.
7. Somente depois da verificação de todas as conexões, a rota remove a linha da organização. As FKs em cascata eliminam os dados relacionais.
8. O backend remove os usuários do Supabase Auth, primeiro os demais membros e por último o administrador que iniciou a exclusão. A sessão do navegador é encerrada ao concluir.

## Bloqueios de integridade

A exclusão não prossegue se houver referências cruzadas com outra organização (conversas, mensagens ou mídias). Referências internas entre conexões da mesma organização e históricos legados sem origem são eliminados porque todo o tenant está sendo removido.

A limpeza é sequencial e idempotente. Se uma sessão, journal, arquivo ou etapa do banco falhar, a organização fica marcada para exclusão e a interface permite retomar. O backend não declara sucesso até confirmar a remoção das conexões, dados da organização e usuários Auth.

## Retomada

A tabela `organization_deletion_jobs` mantém temporariamente os IDs dos usuários e da organização, o estado da operação e códigos técnicos de falha, sem conteúdo de conversas, telefones ou credenciais. Ela não possui FK para a organização nem para Auth, para sobreviver à remoção dos dados originais e permitir retomar a limpeza de usuários. Quando a exclusão termina, os identificadores são substituídos por valores neutros e as listas de membros são esvaziadas.

Estados: `connections_pending`, `organization_pending`, `auth_cleanup_pending`, `owner_cleanup_pending` e `complete`.

Nunca registrar tokens, códigos de autenticação, telefones, mensagens ou arquivos nos logs de exclusão.
