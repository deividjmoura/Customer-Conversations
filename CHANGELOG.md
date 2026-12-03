# Changelog

## [Unreleased]

### Added
- Caixa de entrada por ID de conexão WhatsApp, com seletor permanente, preferência por usuário e navegação de notificações entre conexões.
- Arquivamento e restauração persistentes por conversa, sem excluir mensagens; consulta separada de arquivadas.
- Migration aditiva `0038_connection_scoped_inbox.sql`, proveniência explícita para novas mensagens e proteção contra alteração da identidade de conversas/mensagens.
- Relatório SQL somente leitura para auditoria de origem histórica e testes PostgreSQL 16 de isolamento, reconexão e arquivamento.

### Changed
- Consultas do dashboard limitadas à conexão e ao estado de arquivamento; troca de conexão limpa painéis, dock, minimizadas e modo dividido.
- Cartões deixam de repetir o sufixo do telefone; ações de arquivamento usam ícones compactos com rótulo acessível.

### Security
- Ações da caixa de entrada informam a conexão esperada e são verificadas com RLS antes de leitura/envio; autorizações existentes continuam obrigatórias.
- Ingestão de eventos brutos valida a conta observada no recebimento antes da persistência. Journals brutos antigos sem evidência de conta permanecem pendentes, sem atribuição inferida; revisar antes de adotar esta versão do serviço.
- Nenhum dado histórico é movido ou corrigido automaticamente. A origem de mensagens legadas continua inconclusiva sem evidência independente.
