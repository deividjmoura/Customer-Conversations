# Política de Segurança da Informação e Privacidade

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial:** a Seção 5 (“Regra de somente leitura”) e o item “Somente leitura garantido por arquitetura e testes” do Checklist de liberação estão desatualizados: o código já implementa escritas controladas (envio de mensagens/mídias pelo serviço, RLS e auditoria de acesso).

**Status:** padrão interno mínimo; controles precisam ser implementados e testados antes de serem declarados ativos.  
**Responsável:** [RESPONSÁVEL TÉCNICO/SEGURANÇA]  
**Aprovação:** [RESPONSÁVEL DA ORGANIZAÇÃO]  
**Revisão:** pelo menos anual e após mudanças ou incidentes relevantes.

## 1. Objetivo

Proteger confidencialidade, integridade e disponibilidade dos dados de conta, vendedores, clientes e conversas tratados pelo Customer-Conversations.

## 2. Princípios obrigatórios

- Menor privilégio e necessidade de conhecer.
- Isolamento de dados entre organizações/tenants.
- Segurança por padrão e minimização de dados.
- Segredos somente em ambiente de servidor/gerenciador de segredos.
- Validação de autorização no servidor, nunca apenas na interface.
- Auditoria de ações administrativas e de acesso sensível.
- Separação entre demonstração e produção.
- Nenhuma funcionalidade de escrita no WhatsApp.

## 3. Identidade e acesso

- Exigir autenticação individual; proibir contas compartilhadas.
- Aplicar RBAC por organização e função.
- Verificar autorização em cada operação de leitura, exportação e administração.
- Aplicar RLS no banco como camada adicional, com políticas testadas contra acesso cruzado.
- Proteger operações privilegiadas com autenticação reforçada/MFA quando disponível.
- Revogar sessões e acessos ao desligamento ou mudança de função.
- Revisar periodicamente administradores e permissões.
- Não confiar em identificadores de organização enviados pelo cliente sem validação de associação no servidor.

## 4. Dados e criptografia

- Usar TLS em trânsito.
- Usar criptografia em repouso oferecida pelo provedor e avaliar criptografia adicional para dados especialmente sensíveis.
- Armazenar chaves e tokens em gerenciador de segredos ou serviço seguro no backend.
- Nunca colocar service-role, chaves privadas, tokens de WhatsApp ou credenciais em código, logs, frontend, repositório ou variáveis públicas.
- Rotacionar credenciais após suspeita de exposição e em ciclos definidos.
- Mascarar números e identificadores em telas e logs quando não forem necessários integralmente.
- Evitar registrar corpo de mensagens em logs operacionais.

## 5. Regra de somente leitura

A camada de integração, APIs e permissões devem impedir tecnicamente operações de envio, resposta, início, edição, exclusão, reação e encaminhamento de mensagens. Não basta ocultar botões na interface.

A integração deve expor somente operações de leitura necessárias. Testes automatizados devem falhar se endpoints ou permissões de escrita forem introduzidos. Credenciais não devem possuir escopos de envio quando o provedor permitir limitar escopos.

## 6. Integrações e sessões

- Não ativar integração WhatsApp real sem análise dos termos do provedor e aprovação documentada.
- Não coletar QR Code ou credenciais por meio de formulário improvisado.
- Sessões e tokens, se algum dia necessários, ficam isolados no backend, criptografados e acessíveis apenas ao serviço responsável.
- Não armazenar sessões em localStorage, cookies acessíveis por JavaScript ou banco consultável pelo navegador.
- Definir processo de revogação, rotação e desconexão.
- Avaliar dependências, licenças, manutenção e riscos de bibliotecas de terceiros.

## 7. Desenvolvimento seguro

- Revisão de código para autenticação, autorização, RLS, upload, exportação e processamento de conteúdo.
- Dependências fixadas e verificadas; análise de vulnerabilidades.
- Validação de entrada e codificação de saída.
- Proteção contra CSRF, XSS, SSRF, SQL injection, IDOR e abuso de APIs, conforme arquitetura.
- Rate limiting e limites de tamanho/frequência.
- Segregar ambientes e dados; proibir cópia de dados reais para desenvolvimento sem autorização e anonimização adequada.
- Testar backups e restauração.
- Manter inventário de ativos, fluxos de dados e fornecedores.

## 8. Monitoramento e auditoria

Registrar eventos mínimos: autenticação, falhas de acesso, alterações de permissões, exportações, conexão/desconexão, ações administrativas e incidentes. Logs devem ter acesso restrito, retenção definida e proteção contra alteração.

Não registrar senhas, tokens, QR Codes, conteúdo integral de mensagens ou dados pessoais desnecessários.

## 9. Mídias e arquivos

Se upload ou sincronização de mídia for habilitado, implementar limites de tamanho e tipo, validação de conteúdo, armazenamento privado, URLs temporárias, antivírus/varredura quando apropriado e autorização em cada download. Nunca presumir que extensão do arquivo comprova seu tipo.

## 10. Fornecedores e continuidade

Avaliar segurança, contrato, localização, suboperadores, retenção, exclusão, incidentes e transferência internacional de cada fornecedor. Manter plano de backup, restauração, continuidade e encerramento de serviço.

## 11. Pessoas e confidencialidade

Funcionários e prestadores com acesso devem receber orientação, compromisso de confidencialidade e acesso mínimo. Acesso excepcional deve ser justificado, aprovado, registrado e revogado após a necessidade.

## 12. Incidentes

Seguir [Resposta a Incidentes](INCIDENT-RESPONSE.md). Qualquer suspeita de exposição, acesso indevido, perda, alteração não autorizada ou comprometimento de sessão deve ser reportada imediatamente ao responsável.

## 13. Exceções e revisão

Exceções devem ter justificativa, responsável, prazo de validade, avaliação de risco e aprovação formal. Revisar esta política anualmente ou após mudança relevante.

## Checklist de liberação

- [ ] RLS e testes negativos de isolamento entre organizações.
- [ ] Testes de autorização no servidor.
- [ ] Segredos fora do frontend e repositório.
- [ ] MFA para contas privilegiadas, quando disponível.
- [ ] Logs sem conteúdo excessivo.
- [ ] Backups e restauração testados.
- [ ] Exportação e exclusão verificadas.
- [ ] Integração WhatsApp formalmente avaliada antes de ativação.
- [ ] Somente leitura garantido por arquitetura e testes.
