# Backup manual de produção

Este procedimento gera um arquivo local criptografado, sem criar serviços, ambientes, buckets ou alterar dados de produção. O comando apenas lê o PostgreSQL, o bucket opcional e o volume existente do Railway.

## Requisitos

- Node.js 22 e dependências do repositório (`npm ci`).
- `pg_dump` e `pg_restore` versão 17 ou superior.
- Railway CLI autenticado (`railway login`).
- `age` instalado.
- Espaço local suficiente; execute em disco criptografado.

Gere uma chave age local e mantenha a chave privada fora do repositório e separada dos backups:

```bash
mkdir -p ~/.config/age
age-keygen -o ~/.config/age/customer-conversations.key
chmod 600 ~/.config/age/customer-conversations.key
age-keygen -y ~/.config/age/customer-conversations.key
```

Use a chave pública `age1...` como `BACKUP_AGE_RECIPIENT`. Nunca envie a chave privada ao GitHub, Railway ou ChatGPT.

## Variáveis locais

Configure no terminal, sem gravá-las no repositório:

- `SUPABASE_DB_URL`: conexão PostgreSQL direta ou session pooler (não transaction pooler).
- `NEXT_PUBLIC_SUPABASE_URL`: URL do projeto Supabase.
- `RAILWAY_PROJECT_ID`: ID do projeto Railway existente.
- `BACKUP_AGE_RECIPIENT`: chave pública age.
- `BACKUP_AGE_IDENTITY`: caminho da chave privada, necessário para `--verify`.
- Opcionais: `RAILWAY_ENVIRONMENT=production`, `RAILWAY_SERVICE=whatsapp-baileys`, `WHATSAPP_DATA_DIR=/app/data`, `BACKUP_OUTPUT_DIR`.

A chave `SUPABASE_SERVICE_ROLE_KEY` só é necessária para exportar o bucket Storage.

## Execução

Backup de banco e volume WhatsApp:

```bash
node scripts/backup-production.mjs --verify
```

O arquivo criptografado é salvo, por padrão, em `~/.local/share/customer-conversations/backups`. A verificação descriptografa em diretório temporário, valida o tar e o remove ao final.

Para incluir também os objetos do bucket privado:

```bash
node scripts/backup-production.mjs --include-storage --verify
```

**Atenção:** o bucket `whatsapp-media` tinha aproximadamente 2.780 objetos e 1,04 GB na auditoria. `--include-storage` baixa todos os objetos e consome tráfego de saída; confira a cota gratuita antes de executar. A opção é explícita e não é ativada por padrão.

## Conteúdo e limites

O arquivo contém:

- Dump PostgreSQL custom format dos schemas `public` e `private`.
- Arquivo do volume existente `/app/data` do serviço `whatsapp-baileys`, incluindo credenciais, WAL e chave local quando presentes.
- Opcionalmente, objetos do bucket `whatsapp-media` e manifesto com hashes SHA-256.

Não inclui os schemas gerenciados de Supabase Auth, sessões de usuários, nem políticas/configuração do bucket. O manifesto registra essas limitações. A restauração do arquivo criptografado já é comprovada por um teste automático local descartável (`src/lib/backup/backup-restore.test.ts`): o teste executa o fluxo completo de backup, descriptografa, extrai o tar e valida o dump, o volume e o manifesto. A restauração em um projeto substituto de produção (RPO/RTO real) ainda não foi executada e permanece não comprovada.

Execute em horário de baixo movimento. A cópia do volume é feita enquanto o serviço está ativo e não interrompe sessões, mas não é um snapshot transacional da plataforma. Guarde o arquivo criptografado e a chave privada em locais separados.